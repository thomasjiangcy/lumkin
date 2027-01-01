import { Effect, Option } from "effect";

import { Control } from "#control/control.ts";
import { AppCodes } from "./app-codes.ts";
import { LinkNotUsable } from "./setup.ts";
import { newSignIn } from "./signing-in.ts";

const isStillThere = Effect.fnUntraced(function* (passkeyId: string) {
  const control = yield* Control;

  return (yield* control`select 1 from passkeys where credential_id = ${passkeyId}`).length > 0;
});

export const connectApprovedApp = Effect.fn("login.connectApprovedApp")(function* (
  code: string,
  verifier: string,
  userAgent?: string,
) {
  const approved = yield* (yield* AppCodes).take(code, verifier);

  if (Option.isNone(approved) || !(yield* isStillThere(approved.value.passkeyId))) {
    return yield* new LinkNotUsable();
  }
  return yield* newSignIn(approved.value.memberId, userAgent, approved.value.passkeyId);
}, Effect.uninterruptible);
