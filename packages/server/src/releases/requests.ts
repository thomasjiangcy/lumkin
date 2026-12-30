import { Context, Duration, Effect, Layer, Option, PubSub, Queue, Schedule, Stream } from "effect";

import { Control } from "#control/control.ts";
import { clearShared, setShared, sharedSetting } from "#control/settings.ts";
import { version } from "#version.ts";
import { isNewer } from "./releases.ts";
import { Services } from "./services.ts";
import { UpdateFailed } from "./update.ts";

const looksEvery = Duration.seconds(2);

type Changed = Effect.Effect<unknown>;

const start = Effect.fn("updates.start")(function* (to: string, unit: string, changed: Changed) {
  const { startUpdater } = yield* Services;

  yield* setShared("update.request", { to, step: "started" });
  yield* changed;
  yield* Effect.logInfo(`Starting the update to ${to}`);
  yield* startUpdater(unit, process.execPath);
});

const untilEnded = Effect.fnUntraced(function* (unit: string) {
  const { isUpdating } = yield* Services;

  yield* isUpdating(unit).pipe(
    Effect.retry(Schedule.spaced(looksEvery)),
    Effect.repeat({ while: (updating) => updating, schedule: Schedule.spaced(looksEvery) }),
  );
});

const carryOut = Effect.fn("updates.carryOut")(function* (running: string, changed: Changed) {
  const request = Option.getOrUndefined(yield* sharedSetting("update.request"));

  if (request === undefined || request.step === "failed") {
    return;
  }

  const { to, step } = request;
  const { find, whyFailed } = yield* Services;
  const [service] = yield* find(process.execPath);

  const because = yield* Effect.gen(function* () {
    if (service === undefined) {
      return yield* new UpdateFailed({ message: "No systemd user service runs this Lumkin." });
    }
    if (step === "asked" && isNewer(to, running)) {
      yield* start(to, service.unit, changed);
    }
    yield* untilEnded(service.unit);

    return yield* whyFailed(process.execPath);
  }).pipe(
    Effect.catch(({ message }) =>
      Effect.as(Effect.logWarning(`Couldn't start the update: ${message}`), undefined),
    ),
  );

  if (!isNewer(to, running)) {
    yield* Effect.logInfo(`Updated to ${running}`);
    yield* clearShared("update.request");
    return yield* changed;
  }
  yield* Effect.logWarning(`The update to ${to} failed, so this is still ${running}`);
  yield* setShared("update.request", {
    to,
    step: "failed",
    ...(because === undefined ? {} : { because }),
  });
  yield* changed;
});

export class UpdateRequests extends Context.Service<
  UpdateRequests,
  {
    readonly request: (to: string) => Effect.Effect<void>;
    readonly changes: Stream.Stream<void>;
  }
>()("lumkin/UpdateRequests") {
  static readonly layerFor = (running: string) =>
    Layer.effect(
      UpdateRequests,
      Effect.gen(function* () {
        const control = yield* Control;
        const asked = yield* Queue.sliding<void>(1);
        const changes = yield* PubSub.sliding<void>(1);
        const changed = PubSub.publish(changes, undefined);

        yield* carryOut(running, changed).pipe(
          Effect.catchCause((cause) => Effect.logError("Couldn't carry out an update", cause)),
          Effect.andThen(Queue.take(asked)),
          Effect.forever,
          Effect.forkScoped,
        );

        return {
          changes: Stream.fromPubSub(changes),
          request: Effect.fn("updates.request")(
            function* (to: string) {
              const before = Option.getOrUndefined(yield* sharedSetting("update.request"));

              if (before === undefined || before.step === "failed") {
                yield* setShared("update.request", { to, step: "asked" });
                yield* Queue.offer(asked, undefined);
                yield* changed;
              }
            },
            Effect.provideService(Control, control),
            Effect.orDie,
          ),
        };
      }),
    );

  static readonly layer = this.layerFor(version);
}
