import { Console, Duration, Effect, Option } from "effect";

import { Control } from "#control/control.ts";
import { memberCalled, operatorId } from "#control/members.ts";
import { addingLinkFor, linkLasts } from "#login/links.ts";
import { publicUrl } from "#login/public-url.ts";

export const passkey = (name: Option.Option<string>) =>
  Effect.gen(function* () {
    const memberId = yield* Option.match(name, { onNone: () => operatorId, onSome: memberCalled });
    const link = yield* addingLinkFor(yield* publicUrl, memberId);

    yield* Console.error(
      `Open this link within ${Duration.toMinutes(linkLasts)} minutes, on the device to sign in on, ` +
        "to create a passkey there. It works once, while lumkin serve is running.",
    );
    yield* Console.log(link);
  }).pipe(Effect.provide(Control.layer));
