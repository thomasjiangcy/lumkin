import { Context, Effect } from "effect";

import { Members } from "#member/members.ts";
import { Updates } from "#updates.ts";
import { newUnconfirmedSession } from "./new-sign-ins.ts";

export const newSignIn = Effect.fn("login.newSignIn")(
  function* (memberId: string, userAgent?: string, passkeyId?: string) {
    const { open } = yield* Members;
    const { send } = Context.get(yield* open(memberId), Updates);
    const token = yield* newUnconfirmedSession(memberId, userAgent, passkeyId);

    yield* send({ type: "sign-ins-changed" });

    return token;
  },
  Effect.scoped,
  Effect.uninterruptible,
);
