import { rm } from "node:fs/promises";
import * as sea from "node:sea";

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { Data, Deferred, Duration, Effect, Layer, Option, Schedule } from "effect";
import { Socket } from "effect/socket";

import { problemWith } from "#login/public-url.ts";
import { LumkinBase } from "#sandbox/lumkin-base.ts";
import { Sandboxes } from "#sandbox/sandboxes.ts";
import { version } from "#version.ts";
import { answerLumkin } from "./calls.ts";
import { facts, hostName } from "./facts.ts";
import { isNewer, Releases } from "#releases/releases.ts";
import { replaceWith, restartAs } from "#releases/update.ts";
import {
  finishJoining,
  forgetIdentity,
  giveUpJoining,
  type Identity,
  isSaved,
  knownAs,
  readIdentity,
  sandboxFolder,
  startJoining,
  trustFolder,
} from "./identity.ts";
import { answer, newKey } from "./keys.ts";
import { forgetService } from "./service.ts";
import { Dropped, FromLumkin, FromMachine, type Hello, over, path } from "./protocol.ts";

const refusals = {
  signature:
    "Lumkin couldn't check this machine's key. Is its address the one it shows on its page?",
  code: "That code has been used, has expired, or isn't right. Ask Lumkin for a new one.",
  unknown: "Lumkin doesn't know this machine. Ask it to add this machine again.",
};

class Removed extends Data.TaggedError("Removed") {}

class OtherRelease extends Data.TaggedError("OtherRelease")<{ readonly wanted: string }> {}

class Refused extends Data.TaggedError("Refused")<{ readonly reason: keyof typeof refusals }> {
  override readonly message = refusals[this.reason];
}

export class Stopped extends Data.TaggedError("Stopped")<{ readonly message: string }> {}

const greet = Effect.fnUntraced(function* (identity: Identity, join?: (typeof Hello.Type)["join"]) {
  const { address, privateKey } = identity;
  const url = new URL(path, address);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

  const about = yield* facts;
  const { receive, send, calls, gone } = yield* over(
    yield* Socket.makeWebSocket(url.href),
    FromLumkin,
    FromMachine,
  );
  const first = yield* receive;

  if (first.type !== "challenge") {
    return yield* new Dropped({ cause: `Lumkin started with ${first.type}` });
  }

  yield* send({
    type: "hello",
    ...answer(privateKey, new URL(address).origin, first.challenge),
    facts: about,
    ...(join === undefined ? {} : { join }),
  });

  const admission = yield* receive;

  if (admission.type === "refused") {
    if (admission.reason === "removed") {
      return yield* new Removed();
    }
    return yield* new Refused({ reason: admission.reason });
  }
  if (admission.type === "update") {
    return yield* new OtherRelease({ wanted: admission.version });
  }
  if (admission.type !== "welcome") {
    return yield* new Dropped({ cause: `Lumkin answered with ${admission.type}` });
  }

  const left = yield* Deferred.make<never, Removed | Stopped>();
  const answering = answerLumkin(calls, {
    leave: (why) =>
      Deferred.fail(
        left,
        why === "removed"
          ? new Removed()
          : new Stopped({ message: "Another lumkin node on this machine took over." }),
      ),
  });

  return {
    name: admission.name,
    stay: Effect.raceAllFirst([answering, gone, Deferred.await(left)]).pipe(
      Effect.catchTag("Dropped", () => Effect.logWarning("Lost the connection to Lumkin")),
    ),
  };
});

const backoff = Schedule.min([
  Schedule.exponential(Duration.seconds(1), 2),
  Schedule.spaced(Duration.minutes(1)),
]).pipe(Schedule.jittered);

const updateBackoff = Schedule.min([
  Schedule.exponential(Duration.minutes(1), 2),
  Schedule.spaced(Duration.hours(1)),
]).pipe(Schedule.jittered);

const connect = (identity: Identity) =>
  greet(identity).pipe(
    Effect.tap(({ name }) => Effect.logInfo(`Connected to ${identity.address} as ${name}`)),
    Effect.tap(() => Effect.flatMap(LumkinBase, ({ keepReady }) => keepReady)),
    Effect.flatMap(({ stay }) => stay),
    Effect.scoped,
    Effect.tapErrorTag("Dropped", () =>
      Effect.logWarning(`Couldn't reach Lumkin at ${identity.address}. Trying again soon.`),
    ),
    Effect.retry({ schedule: backoff, while: (error) => error._tag === "Dropped" }),
  );

const keepConnected = (identity: Identity) =>
  Effect.repeat(connect(identity), Schedule.jittered(Schedule.spaced(Duration.seconds(1)))).pipe(
    Effect.provide(
      Layer.provideMerge(Sandboxes.layerIn(sandboxFolder), LumkinBase.layerIn(sandboxFolder)),
    ),
  );

const byHand = Effect.fnUntraced(function* (wanted: string) {
  const { address } = yield* Releases;

  return new Stopped({
    message: `Lumkin runs ${wanted} and this machine has ${version}. Get the same release from ${address}/tag/v${wanted}, then run this again.`,
  });
});

const update = Effect.fnUntraced(function* (wanted: string) {
  if (!sea.isSea() || !isNewer(wanted, version)) {
    return yield* Effect.flatMap(byHand(wanted), Effect.fail);
  }

  yield* Effect.logInfo(`Lumkin runs ${wanted}, so this machine is updating from ${version}.`);
  yield* replaceWith(wanted, process.execPath, trustFolder);
  yield* Effect.logInfo(`Updated to ${wanted}`);
  yield* restartAs(process.execPath, "node");
});

const stayUpToDate = (identity: Identity) =>
  keepConnected(identity).pipe(
    Effect.catchTag("OtherRelease", ({ wanted }) => update(wanted)),
    Effect.tapErrorTag("UpdateFailed", ({ message }) =>
      Effect.logWarning(`Couldn't update: ${message} Trying again later.`),
    ),
    Effect.retry({ schedule: updateBackoff, while: (error) => error._tag === "UpdateFailed" }),
  );

export const node = Effect.flatMap(readIdentity, (identity) =>
  stayUpToDate(identity).pipe(
    Effect.catchTag("Removed", () =>
      Effect.gen(function* () {
        if (yield* isSaved(identity)) {
          yield* Effect.promise(() => rm(sandboxFolder, { recursive: true, force: true }));
          yield* forgetService;
          yield* forgetIdentity;
        }
        yield* Effect.logWarning("This machine was removed from Lumkin, so its key was deleted.");
      }),
    ),
  ),
).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor));

export const joinWith = Effect.fnUntraced(function* (address: string, code: string) {
  const url = Option.getOrUndefined(Option.liftThrowable(() => new URL(address))());
  const problem = url === undefined ? "It isn't a web address." : problemWith(url);

  if (url === undefined || problem !== undefined) {
    return yield* new Stopped({ message: `${address} can't be Lumkin's address. ${problem}` });
  }

  const { origin } = url;
  const joinAs = (identity: Identity) =>
    Effect.andThen(startJoining(identity), greet(identity, { code, hostName }));
  const joinAsNew = Effect.suspend(() => joinAs({ address: origin, privateKey: newKey() }));

  yield* Option.match(yield* knownAs(origin), {
    onNone: () => joinAsNew,
    onSome: (identity) =>
      Effect.catchTag(joinAs(identity), ["Refused", "Removed"], () => joinAsNew),
  }).pipe(
    Effect.tapErrorTag("Refused", () => giveUpJoining),
    Effect.catchTags({
      Dropped: () => new Stopped({ message: `Couldn't reach Lumkin at ${origin}.` }),
      OtherRelease: ({ wanted }) => Effect.flatMap(byHand(wanted), Effect.fail),
    }),
    Effect.tap(({ name }) =>
      Effect.andThen(
        finishJoining,
        Effect.logInfo(
          `Joined ${origin} as ${name}. To keep this machine connected in the background, run lumkin node install. To connect it only while a command runs, run lumkin node.`,
        ),
      ),
    ),
    Effect.scoped,
  );
}, Effect.provide(NodeSocket.layerWebSocketConstructor));
