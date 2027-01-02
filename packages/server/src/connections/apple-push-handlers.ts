import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import { environmentsOf, isRelayed, pushDevicesOf } from "#control/push-devices.ts";
import { Member } from "#member/member.ts";
import { nowConnected } from "#thread/answers.ts";
import { ApplePush } from "./apple-push.ts";

export const ApplePushHandlers = HttpApiBuilder.group(
  MemberApi,
  "applePush",
  Effect.fn(function* (handlers) {
    const push = yield* ApplePush;
    const { id: memberId } = yield* Member;

    return handlers.handle("connect", ({ payload }) =>
      Effect.gen(function* () {
        if (!(yield* Effect.orDie(isOperator))) {
          return yield* new HttpApiError.Forbidden();
        }
        const device = (yield* Effect.orDie(pushDevicesOf(memberId)))
          .flatMap((each) => (isRelayed(each) ? [] : [each]))
          .at(-1);

        if (device === undefined) {
          return yield* new HttpApiError.Conflict();
        }
        const environments = yield* Effect.orDie(environmentsOf(device.team));

        yield* Effect.forEach(environments, (to) => push.check(payload, to), {
          discard: true,
        }).pipe(
          Effect.catchTags({
            KeyRefused: () => Effect.fail(new HttpApiError.BadRequest()),
            PushRefused: () => Effect.fail(new HttpApiError.BadRequest()),
            PushUnavailable: () => Effect.fail(new HttpApiError.ServiceUnavailable()),
          }),
        );
        yield* Effect.orDie(push.save(payload));
        yield* Effect.orDie(
          nowConnected(
            { kind: "notifications" },
            "The owner set up notifications, so the Lumkin app can now notify everyone here who has turned them on.",
          ),
        );
      }),
    );
  }),
);
