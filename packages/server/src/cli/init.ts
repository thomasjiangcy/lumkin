import { Console, Duration, Effect } from "effect";

import { Control } from "#control/control.ts";
import { linkLasts, newPasskeyLink } from "#login/links.ts";
import { publicUrl } from "#login/public-url.ts";

export const init = Effect.gen(function* () {
  const link = yield* newPasskeyLink(yield* publicUrl);

  yield* Console.error(
    `Open this link within ${Duration.toMinutes(linkLasts)} minutes to create a passkey and become ` +
      "Lumkin's owner. It works once, while lumkin serve is running.",
  );
  yield* Console.log(link);
}).pipe(Effect.provide(Control.layer));
