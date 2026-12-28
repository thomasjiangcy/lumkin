import * as NodeServices from "@effect/platform-node/NodeServices";
import { Cache, Context, Duration, Effect, Exit, Layer, Option, Path } from "effect";
import type { SqlClient } from "effect/sql";

import { Member } from "#member/member.ts";
import { type Build, buildIn } from "#nooks/builds.ts";
import { draftFolder } from "#nooks/draft.ts";
import { groupWorkspaceOf } from "#thread/kind.ts";
import type { Environment } from "./environment.ts";
import { local } from "./local.ts";
import { writesOnlyIn } from "./writes-only-in.ts";

export class Environments extends Context.Service<
  Environments,
  {
    readonly forThread: (
      threadId: string,
    ) => Effect.Effect<
      Context.Service.Shape<typeof Environment>,
      Effect.Error<ReturnType<typeof groupWorkspaceOf>>,
      SqlClient.SqlClient
    >;
  }
>()("lumkin/Environments") {}

const draftEnvironment = ({ nookId, name, state }: Build) =>
  draftFolder(nookId).pipe(
    Effect.flatMap(local),
    Effect.flatMap((draft) =>
      writesOnlyIn(draft, {
        what: `the draft of ${name}`,
        now: state === "building",
        always: "attachments",
      }),
    ),
    Effect.orDie,
  );

export const localIn = (folder: string) =>
  Layer.effect(
    Environments,
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const own = yield* local(path.join(folder, "workspace"));
      const groups = yield* Cache.makeWith((id: string) => local(path.join(folder, "groups", id)), {
        capacity: Infinity,
        timeToLive: (made) => (Exit.isSuccess(made) ? Duration.infinity : Duration.zero),
      });

      const services =
        yield* Effect.context<Effect.Services<ReturnType<typeof draftEnvironment>>>();
      const inDraft = (build: Build) => Effect.provide(draftEnvironment(build), services);

      return {
        forThread: Effect.fnUntraced(function* (threadId) {
          const build = yield* buildIn(threadId);

          if (Option.isSome(build)) {
            return yield* inDraft(build.value);
          }
          return yield* Option.match(yield* groupWorkspaceOf(threadId), {
            onNone: () => Effect.succeed(own),
            onSome: (id) => Effect.orDie(Cache.get(groups, id)),
          });
        }),
      };
    }),
  ).pipe(Layer.provide(NodeServices.layer));

export const localInData = Layer.unwrap(Effect.map(Member, ({ folder }) => localIn(folder)));
