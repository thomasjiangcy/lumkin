import { Duration, Effect, Option, Schedule } from "effect";

import type { Channel, ChannelFailed } from "./channel.ts";
import { Draining } from "#draining.ts";
import { nowBlocked } from "./blocking.ts";
import { recordMoved } from "./threads.ts";

export interface Paired {
  readonly account: string;
  readonly pairedAt: number;
}

const backoff = Schedule.min([
  Schedule.exponential(Duration.seconds(1), 2),
  Schedule.spaced(Duration.minutes(5)),
]);

const isWorthRetrying = ({ why }: ChannelFailed) => why === "unavailable" || why === "refused";

export const persist = <A, R>(
  { name, provider }: Channel,
  externalId: string,
  effect: Effect.Effect<A, ChannelFailed, R>,
) =>
  Effect.flatMap(Draining, ({ mustFinish }) => mustFinish(effect)).pipe(
    Effect.tapError((failed) =>
      isWorthRetrying(failed)
        ? Effect.andThen(
            Effect.logWarning(`Couldn't send to ${name}, so Lumkin will try again`),
            failed.retryAfter === undefined ? Effect.void : Effect.sleep(failed.retryAfter),
          )
        : Effect.void,
    ),
    Effect.retry({ schedule: backoff, while: isWorthRetrying }),
    Effect.map(Option.some),
    Effect.catchTag("ChannelFailed", ({ why }) =>
      why === "gone"
        ? Effect.as(
            Effect.andThen(
              Effect.logWarning(
                `Lumkin can't write to someone on ${name} anymore, so it stopped sending replies there`,
              ),
              nowBlocked(provider, externalId, true),
            ),
            Option.none<A>(),
          )
        : Effect.succeedNone,
    ),
  );

export type Record<E, R> = (sentAs: string) => Effect.Effect<void, E, R>;

export const sendAndRecord = <E, R, R2>(
  channel: Channel,
  externalId: string,
  sending: Effect.Effect<string, ChannelFailed, R>,
  record: Record<E, R2>,
) =>
  persist(
    channel,
    externalId,
    Effect.tap(sending, (sentAs) => Effect.orDie(record(sentAs))),
  );

export const redraw = (
  channel: Channel,
  externalId: string,
  id: string,
  redrawing: Effect.Effect<string, ChannelFailed>,
) =>
  sendAndRecord(channel, externalId, redrawing, (sentAs) =>
    recordMoved(channel.provider, externalId, id, sentAs),
  );
