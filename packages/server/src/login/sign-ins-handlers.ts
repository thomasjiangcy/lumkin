import { Effect, Option } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import type { Device } from "@lumkin/api/login.ts";
import { deviceName } from "@lumkin/words/devices.ts";
import { en } from "@lumkin/words/en.ts";
import { Member } from "#member/member.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, openAsks } from "#thread/asks.ts";
import { threadIn } from "#thread/threads.ts";
import { Updates } from "#updates.ts";
import { confirmSignIn } from "./new-sign-ins.ts";
import { passkeysOf } from "./passkeys.ts";
import { endOtherSignIns, endSignIn, signInsOf } from "./sessions.ts";
import { sessionToken } from "./while-signed-in.ts";

const finishedResult = (devices: ReadonlyArray<typeof Device.Type>) =>
  `The owner closed the list. They're still signed in on: ${devices.map((device) => deviceName(en, device)).join(", ")}.`;

export const SignInsHandlers = HttpApiBuilder.group(
  MemberApi,
  "signIns",
  Effect.fn(function* (handlers) {
    const { id: memberId } = yield* Member;
    const { endFor, send } = yield* Updates;

    return handlers
      .handle("list", () =>
        Effect.flatMap(sessionToken, (token) => signInsOf(memberId, token)).pipe(Effect.orDie),
      )
      .handle("passkeys", () => Effect.orDie(passkeysOf(memberId)))
      .handle("end", ({ params: { id } }) =>
        Effect.gen(function* () {
          const ended = yield* Effect.orDie(endSignIn(memberId, id));

          if (Option.isNone(ended)) {
            return yield* new HttpApiError.NotFound();
          }
          yield* endFor(ended.value);
          yield* send({ type: "sign-ins-changed" });
        }).pipe(Effect.uninterruptible),
      )
      .handle("endOthers", () =>
        Effect.flatMap(sessionToken, (token) => endOtherSignIns(memberId, token)).pipe(
          Effect.flatMap(Effect.forEach(endFor, { discard: true })),
          Effect.andThen(send({ type: "sign-ins-changed" })),
          Effect.uninterruptible,
          Effect.orDie,
        ),
      )
      .handle("confirm", ({ params: { id } }) =>
        Effect.gen(function* () {
          const signIns = yield* Effect.orDie(signInsOf(memberId, yield* sessionToken));

          if (!signIns.some((signIn) => signIn.id === id && signIn.unconfirmed)) {
            return yield* new HttpApiError.NotFound();
          }
          yield* Effect.orDie(confirmSignIn(memberId, id));
        }).pipe(Effect.uninterruptible),
      )
      .handle("finish", ({ params: { id, toolCallId } }) =>
        Effect.gen(function* () {
          const threadId = yield* Effect.orDie(threadIn(id));
          const asks = yield* Effect.orDie(openAsks(threadId));

          if (!asks.some((ask) => ask.kind === "sign-ins" && ask.toolCallId === toolCallId)) {
            return yield* new HttpApiError.NotFound();
          }
          const signIns = yield* Effect.orDie(signInsOf(memberId, yield* sessionToken));

          yield* Effect.orDie(
            acceptAsk(threadId, toolCallId, finishedResult(signIns.map(({ device }) => device))),
          );
          yield* Effect.orDie(carryOn(threadId));
        }),
      );
  }),
);
