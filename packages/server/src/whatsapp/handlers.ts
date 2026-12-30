import { Effect, Option, Stream } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import type { Linking } from "@lumkin/api/connections/whatsapp.ts";
import { isOperator } from "#control/members.ts";
import { nowConnected } from "#thread/answers.ts";
import { connectedTo } from "./channel.ts";
import { newPairingLink, pairedNumber } from "./pairing.ts";
import { type Linking as Linked, WhatsApp } from "./whatsapp.ts";

const working = Effect.map(
  Effect.flatMap(WhatsApp, ({ account }) => account),
  Option.filter(({ stopped }) => stopped === undefined),
);

type Step = typeof Linking.Type;

const stepFor = Effect.fnUntraced(function* (
  linking: Linked,
): Effect.fn.Return<
  Step,
  never,
  Effect.Services<ReturnType<typeof nowConnected> | typeof pairedNumber>
> {
  if ("qr" in linking) {
    return { type: "code", qr: linking.qr };
  }
  const { number } = linking.linked;
  const paired = Option.isSome(yield* pairedNumber);

  if (paired) {
    const { connected, result } = connectedTo(number);

    yield* Effect.orDie(nowConnected(connected, result));
  }
  return { type: "linked", number, paired };
});

export const WhatsAppHandlers = HttpApiBuilder.group(
  MemberApi,
  "whatsapp",
  Effect.fn(function* (handlers) {
    const { link } = yield* WhatsApp;

    return handlers
      .handle("status", () =>
        Effect.gen(function* () {
          const account = yield* working;

          return {
            number: Option.match(account, { onNone: () => null, onSome: ({ number }) => number }),
            paired: Option.isSome(yield* pairedNumber),
          };
        }),
      )
      .handle("link", () =>
        Effect.gen(function* () {
          if (!(yield* Effect.orDie(isOperator))) {
            return yield* new HttpApiError.Forbidden();
          }
          const context = yield* Effect.context<Effect.Services<ReturnType<typeof stepFor>>>();

          return Stream.concat(
            Stream.make<ReadonlyArray<Step>>({ type: "starting" }),
            link.pipe(
              Stream.mapEffect((step) => Effect.provideContext(stepFor(step), context)),
              Stream.catchTag("LinkingFailed", ({ why }) =>
                Stream.make<ReadonlyArray<Step>>({ type: "failed", why }),
              ),
            ),
          );
        }),
      )
      .handle("pair", () =>
        Effect.flatMap(
          working,
          Option.match({
            onNone: () => Effect.fail(new HttpApiError.NotFound()),
            onSome: ({ number }) => Effect.orDie(newPairingLink(number)),
          }),
        ),
      );
  }),
);
