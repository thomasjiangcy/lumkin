import { Effect, Option, Schema } from "effect";

import { TranscriptionService } from "@lumkin/api/providers.ts";
import { type Connector, unlessOperator } from "#connections/connectors.ts";
import { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import { clearShared, sharedSetting } from "#control/settings.ts";
import { Member } from "#member/member.ts";
import { TranscriptionProblem } from "./problem.ts";
import { Transcribers } from "./transcribers.ts";

const connections = Effect.gen(function* () {
  if (!(yield* isOperator)) {
    return [];
  }
  const provider = yield* sharedSetting("transcription.provider");
  const problem = yield* Effect.flatMap(TranscriptionProblem, ({ current }) => current);
  const withKey = yield* Effect.filter(yield* Transcribers, ({ hasKey }) => hasKey);
  const keyFor = withKey.map(({ name }) => name).find(Schema.is(TranscriptionService)) ?? null;

  return Option.toArray(provider).map((provider) => ({
    kind: "transcription" as const,
    provider,
    problem: Option.getOrNull(problem),
    keyFor,
  }));
}).pipe(Effect.orDie);

const disconnect = Effect.gen(function* () {
  yield* Effect.forEach(yield* Transcribers, ({ forget }) => forget, { discard: true });
  yield* clearShared("transcription.provider");
  yield* Effect.flatMap(TranscriptionProblem, ({ became }) => became(null));

  return {
    result:
      "The owner turned off transcription, so audio isn't turned into text anymore, for them or anyone they've invited.",
  };
}).pipe(Effect.orDie);

export const transcriptionConnector = Effect.gen(function* () {
  const context = yield* Effect.context<Transcribers | TranscriptionProblem | Control | Member>();
  const places = (yield* Transcribers).map(({ place }) => place).join(" or ");

  return {
    name: "transcription",
    about: `"transcription" turns audio into text for the owner and anyone they invited, ${places}: they choose on the card.`,
    blockedReason: Effect.provide(
      unlessOperator(
        "Only the person who runs this Lumkin can set up turning audio into text, once for everyone.",
      ),
      context,
    ),
    connections: Effect.provide(connections, context),
    disconnect: () => Effect.provide(disconnect, context),
  } satisfies Connector;
});
