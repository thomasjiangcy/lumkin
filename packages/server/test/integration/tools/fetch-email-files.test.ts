import { randomBytes } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted, Schema, Stream } from "effect";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Environment } from "#environment/environment.ts";
import { Environments } from "#environment/environments.ts";
import * as LocalFiles from "#files/local.ts";
import { fetchEmailFiles } from "#tools/fetch-email-files.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "../connections/google-api.ts";
import { inNewDataDirectory, main, NewWorkspace, ServerDatabase } from "../new-database.ts";

const returnAddress = "http://localhost/connections/google/finish";
const context = { threadId: main, callId: "call_0" };
const Inserted = Schema.Struct({ id: Schema.String, threadId: Schema.String });

type Attachment = {
  readonly name: string;
  readonly type: string;
  readonly contents: Uint8Array | string;
};

const emailWith = (attachments: ReadonlyArray<Attachment>) =>
  [
    "From: bo@example.com",
    "To: ana@example.com",
    "Subject: Papers",
    'Content-Type: multipart/mixed; boundary="edge"',
    "",
    "--edge",
    "Content-Type: text/plain",
    "",
    "Here they are.",
    ...attachments.flatMap(({ name, type, contents }) => [
      "--edge",
      `Content-Type: ${type}; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`,
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(contents).toString("base64"),
    ]),
    "--edge--",
  ].join("\r\n");

const withMailbox = <A, E, R>(
  test: (
    receive: (attachments: ReadonlyArray<Attachment>) => Effect.Effect<typeof Inserted.Type>,
    signInAs: (email: string) => Effect.Effect<void>,
  ) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { url } = yield* startGoogleApi(returnAddress);

    return yield* Effect.gen(function* () {
      const google = yield* Google;
      yield* Effect.flatMap(GoogleSetup, ({ saveClient }) =>
        saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
      );
      const signInAs = (email: string) =>
        google.signIn(returnAddress).pipe(
          Effect.flatMap((started) => consent(started.url, email)),
          Effect.flatMap(google.finish),
          Effect.orDie,
          Effect.asVoid,
        );
      const receive = Effect.fnUntraced(function* (attachments: ReadonlyArray<Attachment>) {
        const token = Option.getOrThrow(yield* google.token("ana@example.com"));
        const response = yield* Effect.promise(() =>
          fetch(`${url}/gmail/v1/users/me/messages`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${Redacted.value(token)}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              raw: Buffer.from(emailWith(attachments)).toString("base64url"),
            }),
          }),
        );

        return Schema.decodeUnknownSync(Inserted)(yield* Effect.promise(() => response.json()));
      }, Effect.orDie);

      return yield* test(receive, signInAs);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(Google.layer).pipe(
            Layer.provideMerge(googleSetupAt(url, "http://127.0.0.1:9")),
          ),
          LocalFiles.layer,
          Layer.effect(
            Environment,
            Effect.flatMap(Environments, ({ forThread }) => forThread(main)),
          ).pipe(Layer.provide(NewWorkspace)),
        ).pipe(Layer.provideMerge(inNewDataDirectory(ServerDatabase))),
      ),
    );
  });

const refusal = (args: Parameters<typeof fetchEmailFiles.run>[0]) =>
  Effect.map(Effect.flip(fetchEmailFiles.run(args, context)), (error) =>
    error._tag === "ToolFailed" ? error.message : error._tag,
  );

it.live("gets an email's files whole, and puts them in the workspace", () =>
  withMailbox((receive, signInAs) =>
    Effect.gen(function* () {
      yield* signInAs("ana@example.com");
      const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), randomBytes(200_000)]);
      const { id } = yield* receive([
        { name: "lease.pdf", type: "application/octet-stream", contents: pdf },
        { name: "costs.csv", type: "text/csv", contents: "rent,1200\n" },
      ]);
      const environment = yield* Environment;
      const inWorkspace = (hash: string, name: string) =>
        environment.readFile(`attachments/${hash.slice(0, 8)}/${name}`).pipe(
          Stream.runCollect,
          Effect.map((chunks) => Buffer.concat(chunks)),
        );

      const [aboutLease, lease, aboutCosts, costs] = yield* fetchEmailFiles.run(
        { message: id },
        context,
      );

      expect(lease).toMatchObject({
        type: "file",
        name: "lease.pdf",
        mediaType: "application/pdf",
        size: pdf.length,
      });
      expect(costs).toMatchObject({ name: "costs.csv", mediaType: "text/csv", size: 10 });
      const hashOf = (part: unknown) =>
        Schema.decodeUnknownSync(Schema.Struct({ hash: Schema.String }))(part).hash;
      expect(aboutLease).toEqual({
        type: "text",
        text: `"lease.pdf": It's at attachments/${hashOf(lease).slice(0, 8)}/lease.pdf.`,
      });
      expect(aboutCosts).toMatchObject({ type: "text" });
      expect((yield* inWorkspace(hashOf(lease), "lease.pdf")).equals(pdf)).toBe(true);
      expect((yield* inWorkspace(hashOf(costs), "costs.csv")).toString()).toBe("rent,1200\n");

      const some = yield* fetchEmailFiles.run({ message: id, names: ["costs.csv"] }, context);
      expect(some).toEqual([aboutCosts, costs]);
    }),
  ),
);

it.live("says why it can't get an email's files", () =>
  withMailbox((receive, signInAs) =>
    Effect.gen(function* () {
      expect(yield* refusal({ message: "any" })).toMatch(/^No Google account is connected\./);

      yield* signInAs("ana@example.com");
      const plain = yield* receive([]);
      const many = yield* receive(
        Array.from({ length: 11 }, (_, index) => ({
          name: `photo-${index}.txt`,
          type: "text/plain",
          contents: `${index}`,
        })),
      );

      expect(yield* refusal({ message: "missing" })).toMatch(/^There's no such email/);
      expect(yield* refusal({ message: plain.id })).toBe("That email has no files attached.");
      expect(yield* refusal({ message: many.id })).toMatch(/^That's 11 files\. .*"photo-10\.txt"/);
      expect(yield* refusal({ message: many.id, names: ["lease.pdf"] })).toMatch(
        /^It has no file by that name\. It has: "photo-0\.txt"/,
      );

      yield* signInAs("bo@example.com");
      expect(yield* refusal({ message: many.id })).toMatch(/^Say which account: /);
      expect(yield* refusal({ message: many.id, account: "bo@example.com" })).toMatch(
        /^There's no such email/,
      );
      expect(yield* refusal({ message: many.id, account: "cleo@example.com" })).toMatch(
        /^Say which account: /,
      );
    }),
  ),
);
