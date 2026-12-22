import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { Data, Duration, Effect, Option, Schedule } from "effect";
import { Socket } from "effect/socket";

import { problemWith } from "#login/public-url.ts";
import { version } from "#version.ts";
import { facts, hostName } from "./facts.ts";
import { Releases } from "./install.ts";
import { forgetIdentity, type Identity, readIdentity, saveIdentity } from "./identity.ts";
import { answer, newKey } from "./keys.ts";
import { forgetService } from "./service.ts";
import { Dropped, FromLumkin, FromMachine, type Hello, over, path, silentFor } from "./protocol.ts";

const refusals = {
  signature:
    "Lumkin couldn't check this machine's key. Is its address the one it shows on its page?",
  code: "That code has been used, has expired, or isn't right. Ask Lumkin for a new one.",
  unknown: "Lumkin doesn't know this machine. Ask it to add this machine again.",
};

class Removed extends Data.TaggedError("Removed") {}

export class Stopped extends Data.TaggedError("Stopped")<{ readonly message: string }> {}

const greet = Effect.fnUntraced(function* (identity: Identity, join?: (typeof Hello.Type)["join"]) {
  const { address, privateKey } = identity;
  const url = new URL(path, address);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

  const about = yield* facts;
  const { receive, send } = yield* over(
    yield* Socket.makeWebSocket(url.href),
    FromLumkin,
    FromMachine,
  );
  const next = Effect.timeoutOrElse(receive, {
    duration: silentFor,
    orElse: () => new Dropped({ cause: "Lumkin went quiet" }),
  });
  const [first] = yield* next;

  if (first.type !== "challenge") {
    return yield* new Dropped({ cause: `Lumkin started with ${first.type}` });
  }

  yield* send({
    type: "hello",
    ...answer(privateKey, new URL(address).origin, first.challenge),
    facts: about,
    ...(join === undefined ? {} : { join }),
  });

  const [admission] = yield* next;

  if (admission.type === "refused") {
    if (admission.reason === "removed") {
      return yield* new Removed();
    }
    return yield* new Stopped({ message: refusals[admission.reason] });
  }
  if (admission.type === "update") {
    return yield* new Stopped({
      message: `Lumkin runs ${admission.version} and this machine has ${version}. Get the same release from ${yield* Releases}/tag/v${admission.version}, then run this again.`,
    });
  }
  if (admission.type !== "welcome") {
    return yield* new Dropped({ cause: `Lumkin answered with ${admission.type}` });
  }

  const answerPings = Effect.flatMap(
    next,
    Effect.forEach(
      Effect.fnUntraced(function* (message) {
        switch (message.type) {
          case "ping":
            return yield* send({ type: "pong" });
          case "replaced":
            return yield* new Stopped({
              message: "Another lumkin node on this machine took over.",
            });
          case "removed":
            return yield* new Removed();
        }
      }),
    ),
  );

  return {
    name: admission.name,
    stay: Effect.forever(answerPings).pipe(
      Effect.catchTag("Dropped", () => Effect.logWarning("Lost the connection to Lumkin")),
    ),
  };
});

const backoff = Schedule.min([
  Schedule.exponential(Duration.seconds(1), 2),
  Schedule.spaced(Duration.minutes(1)),
]).pipe(Schedule.jittered);

const connect = (identity: Identity) =>
  greet(identity).pipe(
    Effect.tap(({ name }) => Effect.logInfo(`Connected to ${identity.address} as ${name}`)),
    Effect.flatMap(({ stay }) => stay),
    Effect.scoped,
    Effect.tapErrorTag("Dropped", () =>
      Effect.logWarning(`Couldn't reach Lumkin at ${identity.address}. Trying again soon.`),
    ),
    Effect.retry({ schedule: backoff, while: (error) => error._tag === "Dropped" }),
  );

const keepConnected = (identity: Identity) =>
  Effect.repeat(connect(identity), Schedule.jittered(Schedule.spaced(Duration.seconds(1))));

export const node = Effect.flatMap(readIdentity, (identity) =>
  keepConnected(identity).pipe(
    Effect.catchTag("Removed", () =>
      Effect.gen(function* () {
        if (yield* forgetIdentity(identity)) {
          yield* forgetService;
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

  const identity = { address: url.origin, privateKey: newKey() };

  yield* greet(identity, { code, hostName }).pipe(
    Effect.catchTag(
      "Dropped",
      () => new Stopped({ message: `Couldn't reach Lumkin at ${identity.address}.` }),
    ),
    Effect.tap(({ name }) =>
      Effect.andThen(
        saveIdentity(identity),
        Effect.logInfo(
          `Joined ${identity.address} as ${name}. To keep this machine connected in the background, run lumkin node install. To connect it only while a command runs, run lumkin node.`,
        ),
      ),
    ),
    Effect.scoped,
  );
}, Effect.provide(NodeSocket.layerWebSocketConstructor));
