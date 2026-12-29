import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { answer, approve, drop, undo } from "./actions.ts";

const orNotFound = <E, R>(changed: Effect.Effect<boolean, E, R>) =>
  Effect.flatMap(Effect.orDie(changed), (yes) =>
    yes ? Effect.void : Effect.fail(new HttpApiError.NotFound()),
  );

export const HeldHandlers = HttpApiBuilder.group(MemberApi, "held", (handlers) =>
  handlers
    .handle("approve", ({ params }) => orNotFound(approve(params.id)))
    .handle("undo", ({ params }) => orNotFound(undo(params.id)))
    .handle("discard", ({ params }) => orNotFound(drop(params.id)))
    .handle("answer", ({ params, payload }) => orNotFound(answer(params.id, payload.choice))),
);
