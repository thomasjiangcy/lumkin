import { Effect, Option, Schema } from "effect";

import type { CredentialsAsked } from "@lumkin/api/credentials.ts";
import { Address, type Credential, Credentials, Variable } from "#credentials/credentials.ts";
import { howToUse } from "#credentials/given.ts";
import { groupNames } from "#credentials/groups.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { groupWorkspaceOf } from "#thread/kind.ts";
import { AskOwner, makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const mostAtOnce = 5;

const sentence = (longest: number) =>
  Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(longest));

type Wanted = (typeof CredentialsAsked.Type)["credentials"][number];

const Page = Schema.String.check(
  Schema.isMaxLength(500),
  Schema.makeFilter(
    (page) => URL.parse(page)?.protocol === "https:" || "Write a whole address with https://",
  ),
);

const place = Effect.fnUntraced(function* (threadId: string) {
  return Option.getOrNull(yield* Effect.orDie(groupWorkspaceOf(threadId)));
});

const needsSandbox = Effect.gen(function* () {
  if (Option.isNone((yield* Workspaces).serverImage)) {
    return yield* new ToolFailed({
      message:
        "Commands on this server run directly on it, not in a sandbox, so a key or token can't be kept from them. This only works when Lumkin runs on Linux. Don't ask for it in the chat instead.",
    });
  }
});

export const requestCredentials = makeTool({
  name: "credentials__request",
  description:
    "Asks the owner for the keys, tokens or passwords that requests from workspace__shell need, with one card in the thread, and waits for them. They're kept encrypted, and you never see one: a command gets a stand-in for it in an environment variable, and the real one takes its place in the headers of HTTPS requests to its own addresses. Never ask for one in the chat. When you write a script, work out everything it needs and ask for all of it at once, then try the script. What a group's chat asks for is only for that group. Services with their own tools, like Google, don't need this.",
  parameters: Schema.Struct({
    reason: sentence(200).annotate({
      description:
        "What you need them for, for the owner, in one short sentence, like “To check Planner against your rota every Monday.”",
    }),
    credentials: Schema.NonEmptyArray(
      Schema.Struct({
        variable: Variable.annotate({
          description:
            "The environment variable it goes in, like PLANNER_TOKEN. To send one you have to another address, or to replace it, give its variable from credentials__list.",
        }),
        name: sentence(60).annotate({
          description: "What the owner would call it, like “Planner token”",
        }),
        addresses: Schema.NonEmptyArray(Address).check(Schema.isMaxLength(mostAtOnce)).annotate({
          description:
            "Every host the requests that need it go to, like api.example.com. It's never sent anywhere else, and the card shows them.",
        }),
        replace: Schema.optionalKey(
          Schema.Boolean.annotate({
            description:
              "true when the service no longer accepts the one you have, so the owner gives a new one",
          }),
        ),
        how_to_get: Schema.optionalKey(
          sentence(200).annotate({
            description:
              "Where the owner finds it, in one short sentence, like “In Planner, open Settings, then API tokens.” Only if you know.",
          }),
        ),
        page: Schema.optionalKey(
          Page.annotate({
            description: "The page where they get it, with https://. Only if you know it's right.",
          }),
        ),
      }),
    ).check(Schema.isMaxLength(mostAtOnce)),
  }),
  replay: "safe",
  run: ({ reason, credentials }, { threadId }) =>
    Effect.gen(function* () {
      yield* needsSandbox;
      const { list } = yield* Credentials;
      const group = yield* place(threadId);
      const kept = new Map(
        (yield* Effect.orDie(list))
          .filter((credential) => credential.group === group)
          .map((credential): [string, Credential] => [credential.variable, credential]),
      );

      if (new Set(credentials.map(({ variable }) => variable)).size < credentials.length) {
        return yield* new ToolFailed({ message: "Each needs a variable of its own." });
      }
      const wanted = credentials.flatMap((credential): ReadonlyArray<Wanted> => {
        const { variable, name, addresses, replace, how_to_get: help, page } = credential;
        const had = kept.get(variable);

        if (had !== undefined && replace !== true) {
          const [first, ...others] = addresses.filter((each) => !had.addresses.includes(each));

          return first === undefined
            ? []
            : [
                {
                  variable,
                  name: had.name,
                  addresses: [first, ...others],
                  asksFor: "addresses",
                },
              ];
        }
        return [
          {
            variable,
            name,
            addresses,
            asksFor: "value",
            ...(help === undefined ? {} : { help }),
            ...(page === undefined ? {} : { page }),
          },
        ];
      });
      const [first, ...others] = wanted;

      if (first === undefined) {
        return yield* new ToolFailed({
          message:
            "You already have these for those addresses, so there's nothing to ask. If the service no longer accepts one, ask again with replace.",
        });
      }
      return yield* new AskOwner({
        asking: {
          kind: "credentials",
          message: reason,
          credentials: [first, ...others],
          ...(group === null
            ? {}
            : {
                group: {
                  id: group,
                  name: (yield* Effect.orDie(groupNames())).get(group) ?? "Group",
                },
              }),
        },
      });
    }),
});

export const listCredentials = makeTool({
  name: "credentials__list",
  description:
    "Lists the keys, tokens and passwords you can use in requests from workspace__shell, with each one's environment variable and the addresses it can be sent to. It never shows the real ones.",
  parameters: noArguments,
  replay: "safe",
  execution: "parallel",
  run: (_, { threadId }) =>
    Effect.gen(function* () {
      const { list } = yield* Credentials;
      const group = yield* place(threadId);
      const groups = yield* Effect.orDie(groupNames());
      const lines = (yield* Effect.orDie(list)).flatMap((credential) => {
        const { name, variable, addresses } = credential;

        if (credential.group === group) {
          return [`${name}: ${howToUse(credential)}`];
        }
        return group === null && credential.group !== null
          ? [
              `${name}: only for the group ${groups.get(credential.group) ?? "Group"} (${credential.group}), as $${variable} to ${addresses.join(", ")}.`,
            ]
          : [];
      });

      return text(lines.join("\n") || "You have none.");
    }),
});

export const removeCredential = makeTool({
  name: "credentials__remove",
  description:
    "Removes a key, token or password the owner gave you, when they ask. It shows them a card in the thread to confirm, and waits for their answer.",
  parameters: Schema.Struct({
    variable: Schema.String.annotate({
      description: "Its environment variable, from credentials__list",
    }),
    group: Schema.optionalKey(
      Schema.String.annotate({
        description: "The group's id, from credentials__list, when it's only for a group",
      }),
    ),
  }),
  replay: "safe",
  run: ({ variable, group = null }) =>
    Effect.gen(function* () {
      const { list } = yield* Credentials;
      const found = (yield* Effect.orDie(list)).find(
        (each) => each.variable === variable && each.group === group,
      );

      if (found === undefined) {
        return yield* new ToolFailed({
          message: `There's no $${variable}${group === null ? "" : " for that group"}. See credentials__list.`,
        });
      }
      return yield* new AskOwner({
        asking: {
          kind: "disconnect",
          from: { kind: "credential", variable, group, name: found.name },
        },
      });
    }),
});
