import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { carryOn } from "#thread/answers.ts";
import { acceptAsk } from "#thread/asks.ts";
import { version } from "#version.ts";
import { JoinCodes } from "./join-codes.ts";
import type { Admission, Hello } from "./protocol.ts";

const freeName = Effect.fnUntraced(function* (hostName: string) {
  const sql = yield* SqlClient.SqlClient;
  const taken = new Set(
    (yield* sql<{ readonly name: string }>`
      select name from machines where removed_at is null
    `).map(({ name }) => name),
  );
  let name = hostName;

  for (let next = 2; taken.has(name); next++) {
    name = `${hostName} ${next}`;
  }

  return name;
});

const Known = Schema.Struct({ id: Schema.Int, name: Schema.String });

type Admitted = {
  readonly id: Option.Option<number>;
  readonly admission: typeof Admission.Type;
  readonly answeredIn: Option.Option<number>;
};

const turnedAway = (admission: typeof Admission.Type): Admitted => ({
  id: Option.none(),
  admission,
  answeredIn: Option.none(),
});

const welcome = (
  { id, name }: typeof Known.Type,
  answeredIn: Option.Option<number> = Option.none(),
): Admitted => ({
  id: Option.some(id),
  admission: { type: "welcome", name },
  answeredIn,
});

const systemOf = ({ os, osVersion, arch }: (typeof Hello.Type)["facts"]) =>
  `${{ macos: "macOS ", windows: "Windows ", linux: "" }[os]}${osVersion} on ${arch}`;

const join = Effect.fn("machines.join")(function* (
  { publicKey, facts }: typeof Hello.Type,
  { code, hostName }: NonNullable<(typeof Hello.Type)["join"]>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const card = yield* Effect.flatMap(JoinCodes, ({ cardWith }) => cardWith(code));

  if (Option.isNone(card)) {
    return turnedAway({ type: "refused", reason: "code" });
  }
  if (facts.version !== version) {
    return turnedAway({ type: "update", version });
  }

  const { threadId, toolCallId } = card.value;
  const name = yield* freeName(hostName);
  const accepted = yield* acceptAsk(
    threadId,
    toolCallId,
    `The owner added ${name}. It's connected now, and runs ${systemOf(facts)}.`,
    { kind: "machine", name },
  );

  if (!accepted) {
    return turnedAway({ type: "refused", reason: "code" });
  }

  const add = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Known,
    execute: () => sql`
      insert into machines ${sql.insert({
        name,
        public_key: Buffer.from(publicKey, "base64url"),
        os: facts.os,
        os_version: facts.osVersion,
        arch: facts.arch,
        version: facts.version,
        last_seen_at: now,
        created_at: now,
      })}
      returning id, name
    `,
  });

  return welcome(yield* add(undefined), Option.some(threadId));
});

const comeBack = Effect.fn("machines.comeBack")(function* ({
  publicKey,
  facts,
}: typeof Hello.Type) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const update = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Known,
    execute: () => sql`
      update machines set os = ${facts.os}, os_version = ${facts.osVersion},
        arch = ${facts.arch}, version = ${facts.version}, last_seen_at = ${now}
      where public_key = ${Buffer.from(publicKey, "base64url")} and removed_at is null
      returning id, name
    `,
  });

  return Option.match(yield* update(undefined), {
    onNone: () => turnedAway({ type: "refused", reason: "unknown" }),
    onSome: (known) =>
      facts.version === version ? welcome(known) : turnedAway({ type: "update", version }),
  });
});

export const admit = Effect.fn("machines.admit")(function* (hello: typeof Hello.Type) {
  const sql = yield* SqlClient.SqlClient;
  const { id, admission, answeredIn } = yield* sql.withTransaction(
    hello.join === undefined ? comeBack(hello) : join(hello, hello.join),
  );

  if (Option.isSome(answeredIn)) {
    yield* carryOn(answeredIn.value);
  }

  return { id, admission };
});

export const seen = Effect.fn("machines.seen")(function* (id: number) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`update machines set last_seen_at = ${now} where id = ${id} and removed_at is null`;
});
