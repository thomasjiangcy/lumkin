import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Exit, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { recordKey } from "#control/machine-keys.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk } from "#thread/asks.ts";
import { version } from "#version.ts";
import type { Card } from "./join-codes.ts";
import { LumkinBaseState } from "#sandbox/lumkin-base.ts";
import { Online } from "./online.ts";
import { type Admission, Facts, type Hello } from "./protocol.ts";

const longestAnswer = Duration.seconds(5);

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

const Known = Schema.Struct({ id: Id, name: Schema.String });

type Admitted = {
  readonly id: Option.Option<string>;
  readonly admission: typeof Admission.Type;
  readonly answeredIn: Option.Option<string>;
};

const turnedAway = (admission: typeof Admission.Type): Admitted => ({
  id: Option.none(),
  admission,
  answeredIn: Option.none(),
});

const welcome = (
  { id, name }: typeof Known.Type,
  answeredIn: Option.Option<string> = Option.none(),
): Admitted => ({
  id: Option.some(id),
  admission: { type: "welcome", name },
  answeredIn,
});

export const systemOf = ({ os, osVersion, arch }: Omit<typeof Facts.Type, "version">) =>
  `${{ macos: "macOS ", windows: "Windows ", linux: "" }[os]}${osVersion} on ${arch}`;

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

  const known = yield* update(undefined);

  if (Option.isSome(known)) {
    return facts.version === version
      ? welcome(known.value)
      : turnedAway({ type: "update", version });
  }

  const removed = yield* sql`
    select 1 from machines where public_key = ${Buffer.from(publicKey, "base64url")}
  `;

  return turnedAway({ type: "refused", reason: removed.length > 0 ? "removed" : "unknown" });
});

const join = Effect.fn("machines.join")(function* (
  hello: typeof Hello.Type,
  { hostName }: NonNullable<(typeof Hello.Type)["join"]>,
  { memberId, threadId, toolCallId }: Card,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const { publicKey, facts } = hello;
  const { id, admission } = yield* comeBack(hello);

  if (admission.type === "welcome") {
    const answered = yield* acceptAsk(
      threadId,
      toolCallId,
      `The owner added ${admission.name} again. It's the same machine as before.`,
      { kind: "machine", name: admission.name },
    );

    return { id, admission, answeredIn: answered ? Option.some(threadId) : Option.none() };
  }
  if (admission.type === "refused" && admission.reason === "removed") {
    return turnedAway(admission);
  }
  if (facts.version !== version) {
    return turnedAway({ type: "update", version });
  }

  const name = yield* freeName(hostName);
  const accepted = yield* acceptAsk(
    threadId,
    toolCallId,
    `The owner added ${name}, which runs ${systemOf(facts)}.`,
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
        id: randomUUID(),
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

  const added = yield* add(undefined);

  yield* recordKey(publicKey, memberId);

  return welcome(added, Option.some(threadId));
});

export const admit = Effect.fn("machines.admit")(function* (hello: typeof Hello.Type, card?: Card) {
  const sql = yield* SqlClient.SqlClient;
  const { id, admission, answeredIn } = yield* sql.withTransaction(
    hello.join === undefined || card === undefined
      ? comeBack(hello)
      : join(hello, hello.join, card),
  );

  if (Option.isSome(answeredIn)) {
    yield* carryOn(answeredIn.value);
  }

  return { id, admission };
});

export const seen = Effect.fn("machines.seen")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`update machines set last_seen_at = ${now} where id = ${id} and removed_at is null`;
});

export const setUpAs = Effect.fn("machines.setUpAs")(function* (
  id: string,
  setup: LumkinBaseState,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const text = JSON.stringify(setup);

  yield* sql`
    update machines set setup = ${text}, setup_at = ${now}
    where id = ${id} and removed_at is null and setup is not ${text}
  `;
});

const setupIn = Schema.decodeUnknownOption(Schema.fromJsonString(LumkinBaseState));

const Machine = Schema.Struct({
  id: Id,
  name: Schema.String,
  lastSeenAt: Schema.Int,
  setup: Schema.NullOr(Schema.String),
  setupAt: Schema.NullOr(Schema.Int),
  ...Facts.fields,
});

export const allMachines = Effect.fn("machines.all")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const online = yield* Effect.flatMap(Online, ({ ids }) => ids);
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Machine,
    execute: () => sql`
      select id, name, os, os_version as osVersion, arch, version, last_seen_at as lastSeenAt,
        setup, setup_at as setupAt
      from machines where removed_at is null order by name
    `,
  });

  return (yield* find(undefined)).map((machine) => ({
    ...machine,
    setup: setupIn(machine.setup),
    online: online.has(machine.id),
  }));
});

export const resourcesOf = Effect.fn("machines.resources")(function* (id: string) {
  const calls = yield* Effect.flatMap(Online, ({ callsTo }) => callsTo(id));

  return Option.isNone(calls)
    ? Option.none()
    : Exit.getSuccess(
        yield* calls.value.resources().pipe(Effect.timeout(longestAnswer), Effect.exit),
      );
});

export const rename = Effect.fn("machines.rename")(function* (id: string, name: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update machines set name = ${name} where id = ${id} and removed_at is null`;
});

export const remove = Effect.fn("machines.remove")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`update machines set removed_at = ${now} where id = ${id} and removed_at is null`;
  yield* Effect.flatMap(Online, ({ end }) => end(id));
});
