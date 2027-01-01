import { Context, Effect, Option } from "effect";

import type { AuthenticationResponse } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { Members } from "#member/members.ts";
import { Updates } from "#updates.ts";
import { PasskeyNotVerified } from "./new-passkeys.ts";
import { endSignInsWith, signedIn } from "./sessions.ts";
import { memberSigningIn } from "./sign-in.ts";

const canRemoveOthers = Effect.fnUntraced(function* (passkeyId: string) {
  const control = yield* Control;

  return (
    (yield* control`
      select 1 from passkeys where credential_id = ${passkeyId} and unconfirmed is null
    `).length > 0
  );
});

const removeWith = Effect.fnUntraced(function* (
  memberId: string,
  passkeyId: string,
  confirmedWith: string,
) {
  const control = yield* Control;

  return yield* control.withTransaction(
    Effect.gen(function* () {
      if (passkeyId === confirmedWith || !(yield* canRemoveOthers(confirmedWith))) {
        return yield* new PasskeyNotVerified();
      }
      const ended = yield* endSignInsWith(memberId, passkeyId);
      const removed = yield* control`
        delete from passkeys where credential_id = ${passkeyId} and member_id = ${memberId}
        returning credential_id
      `;

      return removed.length > 0 ? Option.some(ended) : Option.none();
    }),
  );
});

export const removePasskey = Effect.fn("login.removePasskey")(
  function* (publicUrl: URL, passkeyId: string, response: typeof AuthenticationResponse.Type) {
    const { open } = yield* Members;
    const confirmed = yield* memberSigningIn(publicUrl, response);

    if (!Option.contains(yield* signedIn, confirmed.memberId)) {
      return yield* new PasskeyNotVerified();
    }
    const removed = yield* removeWith(confirmed.memberId, passkeyId, confirmed.passkeyId);

    if (Option.isSome(removed)) {
      const { endFor, send } = Context.get(yield* open(confirmed.memberId), Updates);

      yield* Effect.forEach(removed.value, ({ tokenHash }) => endFor(tokenHash), { discard: true });
      yield* send({ type: "sign-ins-changed" });
    }
    return Option.map(removed, (ended) => ({ signedOut: ended.map(({ id }) => id) }));
  },
  Effect.scoped,
  Effect.uninterruptible,
);
