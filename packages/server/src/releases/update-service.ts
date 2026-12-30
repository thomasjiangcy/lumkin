import { dirname } from "node:path";

import { Clock, Duration, Effect, Exit, FileSystem, Option, Schedule, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { backupsSince, restoreFrom } from "#database/backups.ts";
import { readIdentity, trustFolder } from "#machines/identity.ts";
import { forgetFailure, noteFailure } from "./failure.ts";
import { isNewer } from "./releases.ts";
import { Service, Services } from "./services.ts";
import {
  download,
  failsBecause,
  flush,
  moveInto,
  newest,
  replaceWith,
  UpdateFailed,
} from "./update.ts";

const Unfinished = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  startedAt: Schema.Finite,
  rehearsedFor: Schema.optionalKey(Schema.Finite),
  service: Service,
});
const UnfinishedFile = Schema.fromJsonString(Unfinished);

type Unfinished = typeof Unfinished.Type;

const longAway = Duration.minutes(1);

const recordFor = (program: string) => `${program}.update.json`;
const previousOf = (program: string) => `${program}.previous`;

const restart = Effect.fn("releases.restart")(function* (
  service: Unfinished["service"],
  rehearsedFor = 0,
) {
  const { drain, healthyWithin, start } = yield* Services;
  const within = Duration.sum(healthyWithin, Duration.seconds(Math.ceil(rehearsedFor / 500)));
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);

  yield* drain(service.unit);
  yield* start(service.unit);
  yield* client.get(service.health).pipe(
    Effect.timeout(Duration.seconds(5)),
    Effect.retry(Schedule.spaced(Duration.millis(500))),
    Effect.timeoutOrElse({
      duration: within,
      orElse: () =>
        new UpdateFailed({
          message: `${service.health} didn't answer within ${Duration.format(within)}.`,
        }),
    }),
  );
}, Effect.provide(FetchHttpClient.layer));

const removeBackups = Effect.fnUntraced(function* ({ service, startedAt }: Unfinished) {
  const fs = yield* FileSystem.FileSystem;

  for (const { backups } of yield* backupsSince(service.data, startedAt)) {
    yield* Effect.forEach(backups, (backup) => fs.remove(backup), { discard: true });
  }
});

const begin = Effect.fnUntraced(function* (program: string, unfinished: Unfinished) {
  const fs = yield* FileSystem.FileSystem;
  const record = recordFor(program);
  const partial = `${record}.partial`;

  yield* fs.remove(previousOf(program), { force: true });
  yield* fs.link(program, previousOf(program));
  yield* fs.writeFileString(partial, yield* Schema.encodeEffect(UnfinishedFile)(unfinished));
  yield* moveInto(partial, record);

  return unfinished;
});

const clearUp = Effect.fnUntraced(function* (program: string, unfinished: Unfinished) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.remove(recordFor(program), { force: true });
  yield* flush(dirname(program));
  yield* fs.remove(previousOf(program), { force: true });
  yield* removeBackups(unfinished);
});

const putBack = Effect.fnUntraced(function* (program: string, unfinished: Unfinished) {
  const { from, service, startedAt } = unfinished;
  const fs = yield* FileSystem.FileSystem;
  const { stop } = yield* Services;

  yield* Effect.logWarning(`Putting Lumkin ${from} and its data back`);
  yield* stop(service.unit);
  for (const { database, backups } of yield* backupsSince(service.data, startedAt)) {
    const [first] = backups;

    if (first !== undefined) {
      yield* restoreFrom(database, first);
      yield* flush(dirname(database));
    }
  }
  if (yield* fs.exists(previousOf(program))) {
    yield* fs.rename(previousOf(program), program);
  }
  yield* clearUp(program, unfinished);
  yield* restart(service);
  yield* Effect.logInfo(`Lumkin ${from} is running again`);
});

const trying = <E, R>(program: string, started: Effect.Effect<Unfinished, E, R>) =>
  Effect.acquireRelease(started, (unfinished, exit) =>
    Exit.isSuccess(exit)
      ? Effect.catch(clearUp(program, unfinished), ({ message }) =>
          Effect.logWarning(`Couldn't clear up after the update: ${message}`),
        )
      : Effect.catch(putBack(program, unfinished), ({ message }) =>
          Effect.logError(`Couldn't get Lumkin ${unfinished.from} running again: ${message}`),
        ),
  );

const finishEarlier = Effect.fn("releases.finishEarlier")(function* (program: string) {
  const fs = yield* FileSystem.FileSystem;
  const record = recordFor(program);

  if (!(yield* fs.exists(record))) {
    return;
  }

  const unfinished = yield* Schema.decodeEffect(UnfinishedFile)(yield* fs.readFileString(record));

  yield* Effect.logInfo(`Finishing the update to ${unfinished.to}, which was cut short`);
  yield* trying(program, Effect.succeed(unfinished));
  yield* restart(unfinished.service, unfinished.rehearsedFor).pipe(
    failsBecause({ reason: "start" }),
  );
}, Effect.scoped);

const rehearseWith = Effect.fn("releases.rehearse")(function* (
  program: string,
  to: string,
  data: string,
) {
  const { rehearse } = yield* Services;

  yield* Effect.logInfo(`Trying ${to} on a copy of the data first`);
  const [took, { worked, because }] = yield* Effect.timed(rehearse(program, data));

  if (!worked) {
    return yield* new UpdateFailed({
      message: `${to} didn't work with a copy of the data, so nothing was changed.`,
      because,
    });
  }
  if (Duration.isGreaterThan(took, longAway)) {
    yield* Effect.logInfo(`Lumkin may be away for up to ${Duration.format(took)}`);
  }

  return Duration.toMillis(took);
});

const updateService = Effect.fn("releases.updateService")(function* (
  program: string,
  from: string,
  to: string,
  service: Unfinished["service"],
) {
  const { drain } = yield* Services;
  const partial = yield* download(to, program, trustFolder).pipe(
    failsBecause({ reason: "download" }),
  );
  const rehearsedFor = yield* rehearseWith(partial, to, service.data);
  const startedAt = yield* Clock.currentTimeMillis;

  yield* trying(program, begin(program, { from, to, startedAt, rehearsedFor, service }));
  yield* Effect.logInfo(`Stopping ${service.unit}, once it has finished what can't be cut off`);
  yield* drain(service.unit);
  yield* moveInto(partial, program);
  yield* Effect.logInfo(`Restarting ${service.unit}`);
  yield* restart(service, rehearsedFor).pipe(failsBecause({ reason: "start" }));
}, Effect.scoped);

export const updateFrom = Effect.fn("releases.updateFrom")(
  function* (program: string, from: string) {
    const { find } = yield* Services;

    yield* forgetFailure(program);
    yield* finishEarlier(program);

    const to = yield* newest.pipe(failsBecause({ reason: "download" }));

    if (to === from) {
      return yield* Effect.logInfo(`Lumkin ${from} is already the newest`);
    }
    if (!isNewer(to, from)) {
      return yield* new UpdateFailed({
        message: `The newest release is ${to}, which is older than this one, ${from}.`,
      });
    }

    const [service, ...others] = yield* find(program);

    if (others.length > 0) {
      return yield* new UpdateFailed({
        message: `More than one service runs ${program}, and only one can be updated safely.`,
      });
    }

    const joined = yield* Effect.option(readIdentity);

    if (service === undefined && Option.isSome(joined)) {
      return yield* new UpdateFailed({
        message: `This machine follows the Lumkin at ${joined.value.address}, and updates by itself when that does.`,
      });
    }

    yield* Effect.logInfo(`Updating Lumkin from ${from} to ${to}`);

    if (service === undefined) {
      yield* replaceWith(to, program, trustFolder);
      return yield* Effect.logInfo(
        `Updated to ${to}. No systemd user service was found running it, so restart it yourself.`,
      );
    }

    yield* updateService(program, from, to, service);
    yield* Effect.logInfo(`Updated to ${to}`);
  },
  (updating, program) =>
    updating.pipe(
      Effect.mapError((error) =>
        error._tag === "UpdateFailed" ? error : new UpdateFailed({ message: error.message }),
      ),
      Effect.tapError(({ because }) =>
        because === undefined ? Effect.void : noteFailure(program, because),
      ),
    ),
);
