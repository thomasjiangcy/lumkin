import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Context, Effect, Layer, Option } from "effect";
import type { SqlClient } from "effect/sql";

import { Member } from "#member/member.ts";
import { type Build, buildIn } from "#nooks/builds.ts";
import { draftIn } from "#nooks/draft.ts";
import { groupWorkspaceOf } from "#thread/kind.ts";
import type { Environment } from "./environment.ts";
import { local } from "./local.ts";
import { onlyInFolder } from "./only-in-folder.ts";
import { Workspaces } from "./workspaces.ts";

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

const draftEnvironment = (folder: string, { nookId, name, state }: Build) =>
  local(draftIn(folder, nookId)).pipe(
    Effect.flatMap((draft) =>
      onlyInFolder(draft, {
        what: `the draft of ${name}`,
        writes: state === "building",
        always: "attachments",
      }),
    ),
    Effect.orDie,
  );

export const environmentsIn = (folder: string) =>
  Layer.effect(
    Environments,
    Effect.gen(function* () {
      const { at } = yield* Workspaces;
      const services =
        yield* Effect.context<Effect.Services<ReturnType<typeof draftEnvironment>>>();

      return {
        forThread: Effect.fnUntraced(function* (threadId) {
          const build = yield* buildIn(threadId);

          if (Option.isSome(build)) {
            return yield* Effect.provide(draftEnvironment(folder, build.value), services);
          }
          return yield* Option.match(yield* groupWorkspaceOf(threadId), {
            onNone: () => at(join(folder, "workspace")),
            onSome: (id) => at(join(folder, "groups", id)),
          });
        }),
      };
    }),
  ).pipe(Layer.provide(NodeServices.layer));

export const environmentsInData = Layer.unwrap(
  Effect.map(Member, ({ folder }) => environmentsIn(folder)),
);
