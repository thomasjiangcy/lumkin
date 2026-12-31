import { Context, Effect, Option } from "effect";

import type { Words } from "@lumkin/words/en.ts";
import { CalendarSync } from "#calendar/sync.ts";
import { type Connector, Unreachable } from "#connections/connectors.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import { Member } from "#member/member.ts";
import { permissionWords } from "#connections/permissions.ts";
import { service } from "./calendars.ts";
import { permissionsIn } from "./permissions.ts";
import { beforeAllowing } from "./turning-on.ts";

const blockedReason = Effect.gen(function* () {
  const { client } = yield* GoogleSetup;

  return Option.isSome(yield* client) || (yield* isOperator)
    ? Option.none()
    : Option.some(
        "Google isn't set up here yet. Only the person who runs this Lumkin can set it up, once for everyone.",
      );
}).pipe(Effect.orDie);

const connections = Effect.gen(function* () {
  const { accounts, refused, usedByOthers } = yield* Google;
  const stopped = new Set((yield* refused).map(({ account }) => account));

  return yield* Effect.forEach(yield* accounts, (account) =>
    Effect.map(usedByOthers(account), (usedByOthers) => ({
      kind: "google" as const,
      account,
      refused: stopped.has(account),
      usedByOthers,
    })),
  );
}).pipe(Effect.orDie);

const stopped = Effect.gen(function* () {
  const { refused } = yield* Google;

  return (yield* refused).map(({ account, at }) => ({
    key: `google-refused:${account}:${at}`,
    text: (words: Words, page: string) => words.googleRefused({ account, page }),
  }));
}).pipe(Effect.orDie);

const listed = (words: ReadonlyArray<string>) =>
  words.length === 0 ? "nothing" : words.join(", ");

export const connectedResult = (account: string, scopes: ReadonlyArray<string>) => {
  const allowed = permissionsIn(scopes).map((permission) => permissionWords[permission]);
  const left = Object.values(permissionWords).filter((words) => !allowed.includes(words));

  return [
    `The owner connected ${account}, and lets you: ${listed(allowed)}.`,
    ...(left.length === 0
      ? []
      : [
          `They haven't let you: ${listed(left)}. Ask with settings__request_permission once a task needs one of these.`,
        ]),
    "Its calendars are with the calendar tools, its files with the documents tools, and its email with the email tools for scripts.",
  ].join(" ");
};

export const leftOut = (scopes: ReadonlyArray<string>) => {
  const allowed = permissionsIn(scopes);

  return [
    ...(allowed.includes("read_email") ? [] : ["email" as const]),
    ...(allowed.includes("read_calendars") ? [] : ["calendars" as const]),
  ];
};

const permissions = Effect.fn("google.connector.permissions")(function* (account: string) {
  const google = yield* Google;
  const signedOut = yield* google.token(account).pipe(
    Effect.map(Option.isNone),
    Effect.catchTag("HttpClientError", () => Effect.succeed(false)),
  );

  return signedOut ? Option.none() : Option.some(permissionsIn(yield* google.scopes(account)));
}, Effect.orDie);

export const disconnectedResult = (account: string) =>
  `The owner disconnected ${account}, so you can't use it anymore. Your copy of its calendars is gone, and so are the reminders about those events.`;

const disconnect = Effect.fn("google.connector.disconnect")(function* (account: string) {
  const google = yield* Google;
  const calendars = yield* CalendarSync;

  yield* calendars.release({ service, account });
  yield* google.disconnect(account).pipe(
    Effect.catchTags({
      GoogleUnreachable: () => Effect.fail(new Unreachable()),
      SecretError: Effect.die,
    }),
  );
  yield* calendars.forget({ service, account });

  return { result: disconnectedResult(account) };
});

export const googleConnector = Effect.map(
  Effect.context<
    | Google
    | GoogleSetup
    | CalendarSync
    | Control
    | Member
    | Effect.Services<ReturnType<typeof beforeAllowing>>
  >(),
  (context): Connector => ({
    name: "google",
    about:
      '"google" is Gmail, Calendar and Drive, for one Google account at a time: ask again to add another. Once connected, its calendars are used through the calendar tools, its files through the documents tools, and its email through the codemode tool.',
    brings: ["email", "calendar"],
    blockedReason: Effect.provide(blockedReason, context),
    connections: Effect.provide(connections, context),
    stopping: {
      stopped: Effect.provide(stopped, context),
      changes: Context.get(context, Google).changes,
    },
    permissions: (account) => Effect.provide(permissions(account), context),
    beforeAllowing: (account, permission) =>
      Effect.provide(Effect.orDie(beforeAllowing(account, permission)), context),
    disconnect: (account) => Effect.provide(disconnect(account), context),
  }),
);
