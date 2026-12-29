import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import type { BackupsStatus } from "@lumkin/api/connections/backups.ts";
import type { GoogleStatus } from "@lumkin/api/connections/google.ts";
import type { FileStoreStatus } from "@lumkin/api/connections/file-store.ts";
import type { LocalTranscriptionStatus } from "@lumkin/api/connections/local-transcription.ts";
import type { TelegramStatus } from "@lumkin/api/connections/telegram.ts";
import type { WhatsAppStatus } from "@lumkin/api/connections/whatsapp.ts";

export const statuses = (
  shown: {
    readonly google?: typeof GoogleStatus.Type;
    readonly telegram?: typeof TelegramStatus.Type;
    readonly whatsapp?: typeof WhatsAppStatus.Type;
    readonly backups?: typeof BackupsStatus.Type;
    readonly files?: typeof FileStoreStatus.Type;
    readonly localTranscription?: typeof LocalTranscriptionStatus.Type;
  } = {},
) => {
  const answers: Readonly<Record<string, unknown>> = {
    "/connections/google": shown.google ?? { clientSaved: false, canSetUp: true, accounts: [] },
    "/connections/telegram": shown.telegram ?? {
      bot: null,
      paired: false,
      largeFiles: false,
      groupPrivacy: false,
    },
    "/connections/whatsapp": shown.whatsapp ?? { number: null, paired: false },
    "/connections/backups": shown.backups ?? { on: null, codeToSave: null },
    "/connections/files": shown.files ?? { _tag: "Kept", place: { kind: "server" } },
    "/connections/transcription/local": shown.localTranscription ?? { _tag: "Absent" },
  };

  return Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      const answer = request.method === "GET" ? answers[url.pathname] : undefined;

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          answer === undefined ? new Response(null, { status: 503 }) : Response.json(answer),
        ),
      );
    }),
  );
};
