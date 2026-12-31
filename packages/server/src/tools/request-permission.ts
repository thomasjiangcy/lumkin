import { Effect, Option, Schema } from "effect";

import { Permission } from "@lumkin/api/providers.ts";
import { accountOf, type Connector } from "#connections/connectors.ts";
import { permissionWords } from "#connections/permissions.ts";
import { pickConnection } from "./pick-connection.ts";
import { AskOwner, makeTool, ToolFailed } from "./tool.ts";

const failed = (message: string) => new ToolFailed({ message });

const listed = Permission.literals
  .map((permission) => `${permission} lets you ${permissionWords[permission]}`)
  .join(", ");

export const requestPermission = (connectors: ReadonlyArray<Connector>) => {
  const offered = connectors.filter(({ permissions }) => permissions !== undefined);

  return makeTool({
    name: "settings__request_permission",
    description: `Asks the owner to let you do one more thing in an account they connected, with a card in the thread, and waits for them. Use it once a task needs something they haven't let you do yet, not before. ${listed}.`,
    parameters: Schema.Struct({
      service: Schema.Literals(offered.map(({ name }) => name)),
      account: Schema.optionalKey(
        Schema.String.annotate({
          description:
            "Which one, when several are connected, such as an email address. Without it, you're told which there are.",
        }),
      ),
      permission: Permission,
    }),
    replay: "safe",
    run: Effect.fnUntraced(function* ({ service, account, permission }) {
      const found = yield* pickConnection(offered, service, account);

      if (found.kind !== "google") {
        return yield* failed(`${service} has nothing more to allow.`);
      }
      const picked = accountOf(found);
      const connector = offered.find(({ name }) => name === service);
      const allowed = yield* connector?.permissions?.(picked) ?? Effect.succeedNone;

      if (Option.isNone(allowed)) {
        return yield* failed(
          `${picked} no longer lets you in. The owner can sign in again with settings__connect.`,
        );
      }
      const before = yield* connector?.beforeAllowing?.(picked, permission) ?? Effect.succeedNone;

      if (Option.isSome(before)) {
        return yield* new AskOwner(before.value);
      }
      if (allowed.value.includes(permission)) {
        return yield* failed(
          `The owner already lets you ${permissionWords[permission]} in ${picked}.`,
        );
      }
      return yield* new AskOwner({
        asking: { kind: "permission", service: found.kind, account: picked, permission },
      });
    }),
  });
};
