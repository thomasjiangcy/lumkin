import { randomBytes } from "node:crypto";

import { Duration, Effect, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { publicUrl } from "#login/public-url.ts";
import { isAnswer } from "./keys.ts";
import { admit, seen } from "./machines.ts";
import { Online } from "./online.ts";
import { FromLumkin, FromMachine, over, path, pingEvery, silentFor } from "./protocol.ts";

const helloWithin = Duration.seconds(10);

const connect = Effect.gen(function* () {
  const { origin } = yield* publicUrl;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const socket = yield* over(yield* request.upgrade, FromMachine, FromLumkin);
  const challenge = randomBytes(32).toString("base64url");

  yield* socket.send({ type: "challenge", challenge });

  const [hello] = yield* Effect.timeout(socket.receive, helloWithin);

  if (hello.type !== "hello") {
    return;
  }
  if (!isAnswer(hello, origin, challenge)) {
    return yield* socket.send({ type: "refused", reason: "signature" });
  }

  const { id, admission } = yield* Effect.orDie(admit(hello));

  yield* socket.send(admission);
  if (Option.isNone(id)) {
    return;
  }

  const machine = id.value;
  const { enter } = yield* Online;
  const replaced = yield* enter(machine);
  const ping = Effect.andThen(Effect.sleep(pingEvery), socket.send({ type: "ping" }));

  yield* Effect.logInfo("A machine connected").pipe(Effect.annotateLogs({ machine }));
  yield* Effect.raceAllFirst([
    Effect.forever(Effect.timeout(socket.receive, silentFor)),
    Effect.forever(ping),
    Effect.andThen(replaced, socket.send({ type: "replaced" })),
  ]).pipe(
    Effect.ensuring(
      Effect.andThen(
        Effect.orDie(seen(machine)),
        Effect.logInfo("A machine disconnected").pipe(Effect.annotateLogs({ machine })),
      ),
    ),
  );
}).pipe(
  Effect.scoped,
  Effect.catchTags({ Dropped: () => Effect.void, TimeoutError: () => Effect.void }),
  Effect.as(HttpServerResponse.empty()),
);

export const MachineRoutes = HttpRouter.add("GET", path, connect);
