import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { Effect, Option, Schema, Stream } from "effect";

import { filesPerMessage } from "@lumkin/api";
import type { Content } from "@lumkin/api/content.ts";
import { Google } from "#connections/google.ts";
import { mediaTypeNamed, mediaTypeOf } from "#files/media-type.ts";
import { upload } from "#files/uploads.ts";
import { attachmentsOf } from "#google/attachments.ts";
import { copyToWorkspace } from "./copy-to-workspace.ts";
import { makeTool, ToolFailed } from "./tool.ts";

const unknown = new Set(["", "application/octet-stream"]);

const typeOf = (contents: Uint8Array, given: string, name: string) =>
  Option.getOrElse(mediaTypeOf(contents), () =>
    unknown.has(given.toLowerCase()) ? mediaTypeNamed(name) : given.toLowerCase(),
  );

const quoted = (names: ReadonlyArray<string>) => names.map((name) => `"${name}"`).join(", ");

export const fetchEmailFiles = makeTool({
  name: "fetch_email_files",
  description:
    "Gets the files attached to an email in the owner's Gmail, and gives them to you. Find the email first, with gmail in a codemode script.",
  parameters: Schema.Struct({
    message: Schema.String.annotate({ description: "The email's message id, not its thread's." }),
    names: Schema.optionalKey(
      Schema.NonEmptyArray(Schema.String).annotate({
        description: `The filenames of the ones to get, at most ${filesPerMessage}. Leave it out for all of them.`,
      }),
    ),
    account: Schema.optionalKey(
      Schema.String.annotate({
        description: "Which Google account the email is in. Only needed when there are several.",
      }),
    ),
  }),
  replay: "safe",
  limitsItself: true,
  run: ({ message, names, account }) =>
    Effect.gen(function* () {
      const accounts = yield* Effect.orDie(Effect.flatMap(Google, ({ accounts }) => accounts));
      const from = account ?? (accounts.length === 1 ? accounts[0] : undefined);

      if (from === undefined || !accounts.includes(from)) {
        return yield* new ToolFailed({
          message:
            accounts.length === 0
              ? "No Google account is connected. The owner can connect one with connect."
              : `Say which account: ${accounts.join(" or ")}.`,
        });
      }
      const attached = yield* attachmentsOf(from, message);
      const wanted = attached.filter(({ name }) => names === undefined || names.includes(name));
      const all = quoted(attached.map(({ name }) => name));

      if (attached.length === 0) {
        return yield* new ToolFailed({ message: "That email has no files attached." });
      }
      if (wanted.length === 0) {
        return yield* new ToolFailed({ message: `It has no file by that name. It has: ${all}.` });
      }
      if (wanted.length > filesPerMessage) {
        return yield* new ToolFailed({
          message: `That's ${wanted.length} files. Get at most ${filesPerMessage} at a time, by name. It has: ${all}.`,
        });
      }

      const got = yield* Effect.forEach(wanted, ({ name, mediaType, contents }) =>
        Effect.gen(function* () {
          const bytes = yield* contents;
          const stored = yield* upload(Stream.succeed(bytes), typeOf(bytes, mediaType, name));
          const file = { type: "file" as const, ...stored, name };
          const where = yield* copyToWorkspace(file);

          return [{ type: "text", text: `"${name}": ${where}` }, file] satisfies Content;
        }),
      );

      return got.flat();
    }).pipe(
      Effect.catchTags({
        EmailSignedOut: () =>
          new ToolFailed({
            message:
              "Google no longer lets Lumkin into that account. The owner can sign in again with connect.",
          }),
        NoSuchEmail: () =>
          new ToolFailed({
            message: "There's no such email in that account. Use a message's id, not a thread's.",
          }),
        EmailUnavailable: () =>
          new ToolFailed({ message: "Gmail didn't answer. Try again later." }),
        UploadTooLarge: () => new ToolFailed({ message: "That file is too large for Lumkin." }),
        FileError: ({ reason }) =>
          new ToolFailed({
            message:
              reason === "NoRoom"
                ? "There isn't enough room for it on the server's disk."
                : "It couldn't be saved on the server.",
          }),
        SqlError: Effect.die,
        SchemaError: Effect.die,
      }),
      Effect.provide(FetchHttpClient.layer),
    ),
});
