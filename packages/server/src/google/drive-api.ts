import { Effect } from "effect";
import type { HttpClientRequest } from "effect/http";

import { DocumentsFailed } from "#documents/services.ts";
import { type GoogleRefused, googleAt } from "./api.ts";

const google = googleAt("Google Drive");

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

export const askPlainly = google.ask;
