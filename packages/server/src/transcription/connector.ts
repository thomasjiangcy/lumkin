import { Effect, Option } from "effect";

import { Cloudflare } from "#connections/cloudflare.ts";
import { type Connector, unlessOperator } from "#connections/connectors.ts";
import { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import { clearShared, sharedSetting } from "#control/settings.ts";
import { Member } from "#member/member.ts";
import { TranscriptionModels } from "./local/models.ts";
import { TranscriptionProblem } from "./problem.ts";

const status = Effect.gen(function* () {
  if (!(yield* isOperator)) {
    return [];
  }
  const provider = yield* sharedSetting("transcription.provider");
  const problem = yield* Effect.flatMap(TranscriptionProblem, ({ current }) => current);

  return Option.toArray(provider).map((provider) => ({
    kind: "transcription" as const,
    provider,
    problem: Option.getOrNull(problem),
  }));
}).pipe(Effect.orDie);

const connected = Effect.gen(function* () {
  if (!(yield* isOperator) || Option.isNone(yield* sharedSetting("transcription.provider"))) {
    return [];
  }
  const account = yield* Effect.flatMap(Cloudflare, ({ account }) => account);

  return [
    {
      kind: "transcription" as const,
      keyFor: Option.isSome(account) ? ("cloudflare_workers_ai" as const) : null,
    },
  ];
}).pipe(Effect.orDie);

const disconnect = Effect.gen(function* () {
  const { id } = yield* Member;

  yield* Effect.flatMap(TranscriptionModels, ({ cancel }) => cancel(id));
  yield* clearShared("transcription.provider");
  yield* Effect.flatMap(TranscriptionProblem, ({ became }) => became(null));
  yield* Effect.flatMap(Cloudflare, ({ forget }) => forget);

  return {
    result:
      "The owner turned off transcription, so audio isn't turned into text anymore, for them or anyone they've invited.",
  };
}).pipe(Effect.orDie);

export const transcriptionConnector = Effect.map(
  Effect.context<Cloudflare | TranscriptionModels | TranscriptionProblem | Control | Member>(),
  (context): Connector => ({
    name: "transcription",
    about:
      '"transcription" turns audio into text for the owner and anyone they invited, on this server or through Cloudflare: they choose on the card.',
    blockedReason: Effect.provide(
      unlessOperator(
        "Only the person who runs this Lumkin can set up turning audio into text, once for everyone.",
      ),
      context,
    ),
    status: Effect.provide(status, context),
    connected: Effect.provide(connected, context),
    disconnect: () => Effect.provide(disconnect, context),
  }),
);
