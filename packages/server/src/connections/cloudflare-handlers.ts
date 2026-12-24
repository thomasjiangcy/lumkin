import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import { setShared } from "#control/settings.ts";
import { nowConnected } from "#thread/answers.ts";
import { Member } from "#member/member.ts";
import { TranscriptionProblem } from "#transcription/problem.ts";
import { TranscriptionModels } from "#transcription/local/models.ts";
import { Cloudflare } from "./cloudflare.ts";

export const CloudflareHandlers = HttpApiBuilder.group(
  MemberApi,
  "cloudflare",
  Effect.fn(function* (handlers) {
    const cloudflare = yield* Cloudflare;
    const { id } = yield* Member;
    const { cancel } = yield* TranscriptionModels;
    const { became } = yield* TranscriptionProblem;

    return handlers.handle("connect", ({ payload }) =>
      Effect.gen(function* () {
        if (!(yield* Effect.orDie(isOperator))) {
          return yield* new HttpApiError.Forbidden();
        }
        yield* cloudflare.check(payload).pipe(
          Effect.catchTags({
            CloudflareRefused: () => Effect.fail(new HttpApiError.BadRequest()),
            CloudflareUnavailable: () =>
              Effect.andThen(
                Effect.logWarning("Couldn't ask Cloudflare about the token"),
                Effect.fail(new HttpApiError.ServiceUnavailable()),
              ),
          }),
        );
        yield* cancel(id);
        yield* Effect.orDie(cloudflare.save(payload));
        yield* Effect.orDie(setShared("transcription.provider", "cloudflare_workers_ai"));
        yield* became(null);
        yield* Effect.orDie(
          nowConnected(
            { kind: "transcription" },
            "The owner connected Cloudflare, which turns audio into text for them and anyone they've invited.",
          ),
        );
      }),
    );
  }),
);
