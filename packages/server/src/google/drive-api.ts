import { Data, Effect, Stream } from "effect";
import type { HttpClientRequest } from "effect/http";

import { DocumentsFailed } from "#documents/services.ts";
import { downloadTime } from "#files/sources.ts";
import { type GoogleRefused, googleAt } from "./api.ts";

const google = googleAt("Google Drive");

export class TooLargeToConvert extends Data.TaggedError("TooLargeToConvert") {}

const refused = ({ why, message }: GoogleRefused) =>
  new DocumentsFailed({
    message:
      why === "turned-off"
        ? "Google Drive is off for this Lumkin. Ask for read_files with settings__request_permission, which also gets it turned on."
        : message,
  });

export const askDrive = <A>(
  account: string,
  request: HttpClientRequest.HttpClientRequest,
  read: Parameters<typeof google.ask<A>>[2],
) => Effect.catchTag(google.ask(account, request, read), "GoogleRefused", refused);

const cutOff = () =>
  new DocumentsFailed({ message: "Google Drive stopped before the whole file came. Try again." });

export const streamFromDrive = (account: string, request: HttpClientRequest.HttpClientRequest) =>
  google.ask(account, request, Effect.succeed).pipe(
    Effect.map((response) => ({
      type: response.headers["content-type"] ?? "",
      contents: response.stream.pipe(
        Stream.mapError(cutOff),
        Stream.timeoutOrElse({ duration: downloadTime, orElse: () => Stream.fail(cutOff()) }),
      ),
    })),
    Effect.catchTag(
      "GoogleRefused",
      (error): Effect.Effect<never, DocumentsFailed | TooLargeToConvert> =>
        Effect.fail(error.why === "too-large" ? new TooLargeToConvert() : refused(error)),
    ),
  );

export const askPlainly = google.ask;
