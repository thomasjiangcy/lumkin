import { Clock, Duration, Effect, Layer, Option, Schedule } from "effect";

import { setShared, sharedSetting } from "#control/settings.ts";
import { inTheDay } from "#looks/times.ts";
import { asOperator } from "#member/operator.ts";
import { ownersZone } from "#settings.ts";
import { sayByItself } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";
import { type Condition, lowDisk, lowMemory, serverCondition, written } from "./condition.ts";
import type { ToldAboutServer } from "./told.ts";

const looksEvery = Duration.minutes(1);
const shortFor = Duration.toMillis(Duration.minutes(10));
const memoryAgainAfter = Duration.toMillis(Duration.days(7));
const enoughAgain = 1.5;

const tell = (told: ToldAboutServer, text: string) =>
  Effect.andThen(sayByItself(text), setShared("server.told", told));

export const tellAboutServer = Effect.fn("server.tell")(function* (
  { disk, memory }: Condition,
  shortSince: number | null,
) {
  const now = yield* Clock.currentTimeMillis;
  const told = Option.getOrElse(yield* sharedSetting("server.told"), (): ToldAboutServer => ({
    disk: false,
    memoryAt: null,
  }));

  if (told.disk && disk.free > lowDisk(disk) * enoughAgain) {
    yield* setShared("server.told", { ...told, disk: false });
    return;
  }
  const tellDisk = !told.disk && disk.free < lowDisk(disk);
  const tellMemory =
    memory !== null &&
    shortSince !== null &&
    now - shortSince >= shortFor &&
    (told.memoryAt === null || now - told.memoryAt > memoryAgainAfter);

  if (!tellDisk && !tellMemory) {
    return;
  }
  yield* asOperator(
    Effect.gen(function* () {
      if (inTheDay(now, yield* ownersZone) !== now) {
        return;
      }
      const words = yield* ownersWords;

      if (tellDisk) {
        yield* tell(
          { ...told, disk: true },
          [
            words.serverLowDisk({ free: written(disk.free), total: written(disk.total) }),
            words.serverLookAtDisk,
          ].join("\n\n"),
        );
      } else if (tellMemory) {
        yield* tell(
          { ...told, memoryAt: now },
          [
            words.serverLowMemory({ free: written(memory.free), total: written(memory.total) }),
            words.serverLookAtMemory,
          ].join("\n\n"),
        );
      }
    }),
  );
});

export const TellAboutServer = Layer.effectDiscard(
  Effect.gen(function* () {
    let shortSince: number | null = null;

    const look = Effect.gen(function* () {
      const condition = yield* serverCondition;
      const { memory } = condition;

      shortSince =
        memory !== null && memory.free < lowMemory(memory)
          ? (shortSince ?? (yield* Clock.currentTimeMillis))
          : null;
      yield* tellAboutServer(condition, shortSince);
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("Couldn't check on the server", cause)));

    yield* Effect.forkScoped(Effect.repeat(look, Schedule.spaced(looksEvery)));
  }),
);
