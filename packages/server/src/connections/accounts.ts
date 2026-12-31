import { DateTime, Effect, Option, Result, Schema } from "effect";

import { isDay, startOfDay } from "#calendar/times.ts";
import { describe, optional } from "#codemode/define.ts";
import { CallFailed } from "#codemode/run.ts";
import { howToAllow } from "./connectors.ts";

export interface Account<Permission> {
  readonly account: string;
  readonly permissions: ReadonlyArray<Permission>;
}

export interface Paged<A> {
  readonly found: ReadonlyArray<A>;
  readonly next: string | undefined;
}

const failed = (message: string) => new CallFailed({ message });

export const idIn = (account: string, id: string) => `${account}/${id}`;

const Next = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

export const usualLimit = 20;

export const paging = {
  accounts: optional(
    Schema.NonEmptyArray(Schema.String).annotate({
      description: "Which accounts to look in. Leave it out for all of them",
    }),
  ),
  limit: optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: `How many from each account, ${usualLimit} unless given`,
    }),
  ),
  next: optional(describe("From the last page")),
};

export const Rest = {
  next: optional(
    describe("There are more. Pass it back, with the same filters, for the next ones"),
  ),
  problems: optional(
    Schema.Array(Schema.Struct({ account: Schema.String, message: Schema.String })).annotate({
      description: "Accounts that couldn't be searched. Say so",
    }),
  ),
};

export const written = (time: number, zone: string) =>
  DateTime.formatIsoOffset(
    Option.getOrElse(DateTime.setZoneNamed(DateTime.makeUnsafe(time), zone), () =>
      DateTime.makeUnsafe(time),
    ),
  );

export const dayIn = Effect.fnUntraced(function* (day: string | undefined, zone: string) {
  if (day === undefined) {
    return undefined;
  }
  return isDay(day)
    ? yield* Effect.try({
        try: () => startOfDay(day, zone),
        catch: () => failed(`There's no such day as ${day}.`),
      })
    : yield* failed(`Write ${day} as a day, like 2026-12-24.`);
});

export const accountsWith = <
  Permission extends string,
  Service extends { readonly accounts: Effect.Effect<ReadonlyArray<Account<Permission>>> },
  R,
>({
  services,
  permissionWords,
  noneConnected,
  idsFrom,
}: {
  readonly services: Effect.Effect<ReadonlyArray<Service>, never, R>;
  readonly permissionWords: Record<Permission, string>;
  readonly noneConnected: string;
  readonly idsFrom: string;
}) => {
  type Connected = Account<Permission> & { readonly service: Service };

  const connected = Effect.gen(function* () {
    const each = yield* Effect.forEach(yield* services, (service) =>
      Effect.map(service.accounts, (accounts) =>
        accounts.map((account): Connected => ({ ...account, service })),
      ),
    );

    return each.flat();
  });

  const names = (all: ReadonlyArray<Connected>) =>
    all.map(({ account }) => account).join(", ") || "none";

  const connectedTo = Effect.fnUntraced(function* (account: string) {
    const all = yield* connected;
    const found = all.find((each) => each.account === account);

    return found ?? (yield* failed(`${account} isn't connected. Connected: ${names(all)}.`));
  });

  const allowed = ({ account, permissions }: Connected, permission: Permission) =>
    permissions.includes(permission)
      ? Effect.void
      : failed(
          `The owner hasn't let you ${permissionWords[permission]} in ${account}. ${howToAllow}`,
        );

  const locate = Effect.fnUntraced(function* (id: string, permission: Permission) {
    const all = yield* connected;
    const found = all.find(({ account }) => id.startsWith(`${account}/`));

    if (found === undefined) {
      return yield* failed(
        `${id} isn't an id from a connected account. Use one that ${idsFrom} returned. Connected: ${names(all)}.`,
      );
    }
    yield* allowed(found, permission);

    return { ...found, id: id.slice(found.account.length + 1) };
  });

  const inEach = Effect.fnUntraced(function* <A, E extends { readonly message: string }, R2>(
    asked: { readonly accounts?: ReadonlyArray<string>; readonly next?: string },
    look: (connected: Connected, after: string | undefined) => Effect.Effect<Paged<A>, E, R2>,
  ) {
    const after =
      asked.next === undefined
        ? undefined
        : yield* Schema.decodeUnknownEffect(Next)(asked.next).pipe(
            Effect.mapError(() => failed("next has to be what the last page returned as next.")),
          );
    const wanted =
      after !== undefined
        ? yield* Effect.forEach(Object.keys(after), connectedTo)
        : asked.accounts !== undefined
          ? yield* Effect.forEach(asked.accounts, connectedTo)
          : yield* connected;

    if (wanted.length === 0) {
      return yield* failed(noneConnected);
    }
    const looked = yield* Effect.forEach(
      wanted,
      (connected) =>
        Effect.map(Effect.result(look(connected, after?.[connected.account])), (result) => ({
          account: connected.account,
          result,
        })),
      { concurrency: "unbounded" },
    );
    const pages = looked.flatMap(({ account, result }) =>
      Result.isSuccess(result) ? [{ account, ...result.success }] : [],
    );
    const problems = looked.flatMap(({ account, result }) =>
      Result.isFailure(result) ? [{ account, message: result.failure.message }] : [],
    );
    const next = Object.fromEntries(
      pages.flatMap((page) => (page.next === undefined ? [] : [[page.account, page.next]])),
    );

    if (pages.length === 0) {
      return yield* failed(problems.map(({ message }) => message).join(" "));
    }

    return {
      found: pages.flatMap(({ account, found }) => found.map((each) => ({ account, each }))),
      rest: {
        ...(Object.keys(next).length === 0 ? {} : { next: JSON.stringify(next) }),
        ...(problems.length === 0 ? {} : { problems }),
      },
    };
  });

  return { connected, names, connectedTo, allowed, locate, inEach };
};
