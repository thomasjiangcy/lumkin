import { randomBytes } from "node:crypto";

import { Context, Duration, Effect, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { keyOwner } from "#control/machine-keys.ts";
import { publicUrl } from "#login/public-url.ts";
import { Members } from "#member/members.ts";
import { type Card, JoinCodes } from "./join-codes.ts";
import { isAnswer } from "./keys.ts";
import { MachineSessions } from "./sessions.ts";
import { FromLumkin, FromMachine, type Hello, over, path } from "./protocol.ts";

const helloWithin = Duration.seconds(10);

interface Owner {
  readonly memberId: string;
  readonly card?: Card;
}

const whose = Effect.fnUntraced(function* ({ publicKey, join }: typeof Hello.Type) {
  const owner = yield* Effect.orDie(keyOwner(publicKey));
  const { cardWith } = yield* JoinCodes;
  const card = join === undefined ? Option.none<Card>() : yield* cardWith(join.code);

  if (Option.isNone(card)) {
    return Option.map(owner, (memberId): Owner => ({ memberId }));
  }
  const { memberId } = card.value;

  return Option.isSome(owner) && owner.value !== memberId
    ? Option.none<Owner>()
    : Option.some<Owner>({ memberId, card: card.value });
});

const connect = Effect.gen(function* () {
  const { origin } = yield* publicUrl;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const socket = yield* over(yield* request.upgrade, FromMachine, FromLumkin);
  const challenge = randomBytes(32).toString("base64url");

  yield* socket.send({ type: "challenge", challenge });

  const hello = yield* Effect.timeout(socket.receive, helloWithin);

  if (!isAnswer(hello, origin, challenge)) {
    return yield* socket.send({ type: "refused", reason: "signature" });
  }
  const found = yield* whose(hello);

  if (Option.isNone(found)) {
    return yield* socket.send({
      type: "refused",
      reason: hello.join === undefined ? "unknown" : "code",
    });
  }
  const { memberId, card } = found.value;
  const { open } = yield* Members;
  const { serve } = Context.get(yield* open(memberId), MachineSessions);

  yield* serve(socket, hello, card);
}).pipe(
  Effect.scoped,
  Effect.catchTags({ Dropped: () => Effect.void, TimeoutError: () => Effect.void }),
  Effect.as(HttpServerResponse.empty()),
);

export const MachineRoute = HttpRouter.add("GET", path, connect);
