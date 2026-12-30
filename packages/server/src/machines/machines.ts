import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Exit, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import { nameMyself, unnamed } from "#control/members.ts";
import { Member } from "#member/member.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk } from "#thread/asks.ts";
import { version } from "#version.ts";
import type { Card } from "./join-codes.ts";
import { Runs, type Setup } from "#sandbox/setup.ts";
import { allImages, recordImages } from "#snapshots/images.ts";
import { Online } from "./online.ts";
import { type Admission, Facts, type Hello } from "./protocol.ts";

const longestAnswer = Duration.seconds(5);

const bytesOf = (publicKey: string) => Buffer.from(publicKey, "base64url");

const freeName = Effect.fnUntraced(function* (memberId: string, hostName: string) {
  const control = yield* Control;
  const taken = new Set(
    (yield* control<{ readonly name: string }>`
      select name from machines where member_id = ${memberId} and removed_at is null
    `).map(({ name }) => name),
  );
  let name = hostName;

  for (let next = 2; taken.has(name); next++) {
    name = `${hostName} ${next}`;
  }

  return name;
});

const Owner = Schema.Struct({ memberId: Id });

export const ownerOf = Effect.fn("machines.owner")(function* (publicKey: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.Uint8Array,
    Result: Owner,
    execute: (key) => control`select member_id as memberId from machines where public_key = ${key}`,
  });

  return Option.map(yield* find(bytesOf(publicKey)), ({ memberId }) => memberId);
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
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const update = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Known,
    execute: () => control`
      update machines set os = ${facts.os}, os_version = ${facts.osVersion},
        arch = ${facts.arch}, version = ${facts.version}, last_seen_at = ${now}
      where public_key = ${bytesOf(publicKey)} and removed_at is null
      returning id, name
    `,
  });

  const known = yield* update(undefined);

  if (Option.isSome(known)) {
    return facts.version === version
      ? welcome(known.value)
      : turnedAway({ type: "update", version });
  }

  const removed = yield* control`
    select 1 from machines where public_key = ${bytesOf(publicKey)}
  `;

  return turnedAway({ type: "refused", reason: removed.length > 0 ? "removed" : "unknown" });
});

const join = Effect.fn("machines.join")(function* (
  hello: typeof Hello.Type,
  { hostName }: NonNullable<(typeof Hello.Type)["join"]>,
  { memberId, threadId, toolCallId }: Card,
) {
  const control = yield* Control;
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

  const name = yield* freeName(memberId, hostName);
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
    execute: () => control`
      insert into machines ${control.insert({
        id: randomUUID(),
        member_id: memberId,
        name,
        public_key: bytesOf(publicKey),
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
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  yield* control`update machines set last_seen_at = ${now} where id = ${id} and removed_at is null`;
});

export const setUpAs = Effect.fn("machines.setUpAs")(function* (
  id: string,
  { runs, images }: Setup,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const text = JSON.stringify({ runs });

  const known = yield* control`
    update machines set setup = ${text}, setup_at = iif(setup is ${text}, setup_at, ${now})
    where id = ${id} and removed_at is null returning id
  `;

  if (known.length > 0) {
    yield* recordImages(id, images);
  }
});

const setupIn = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ runs: Schema.Array(Runs) })),
);

const Machine = Schema.Struct({
  id: Id,
  name: Schema.String,
  memberId: Id,
  owner: Schema.NullOr(Schema.String),
  sharedAt: Schema.NullOr(Schema.Int),
  lastSeenAt: Schema.Int,
  setup: Schema.NullOr(Schema.String),
  ...Facts.fields,
});

const nameForOthers = (name: string, owner: string | null) =>
  owner === null ? `${name} of ${unnamed}` : `${owner}'s ${name}`;

export const allMachines = Effect.fn("machines.all")(function* () {
  const control = yield* Control;
  const { id: me } = yield* Member;
  const online = yield* Effect.flatMap(Online, ({ ids }) => ids);
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Machine,
    execute: () => control`
      select machines.id, machines.name, member_id as memberId, members.name as owner,
        shared_at as sharedAt, os, os_version as osVersion, arch, version,
        last_seen_at as lastSeenAt, setup
      from machines join members on members.id = member_id
      where removed_at is null and (member_id = ${me} or shared_at is not null)
      order by member_id <> ${me}, members.name, machines.name
    `,
  });

  const found = yield* find(undefined);
  const images = yield* allImages();

  return found.map(({ memberId, owner, sharedAt, setup, ...machine }) => ({
    ...machine,
    name: memberId === me ? machine.name : nameForOthers(machine.name, owner),
    mine: memberId === me,
    shared: sharedAt !== null,
    runs: Option.match(setupIn(setup), { onNone: () => [], onSome: ({ runs }) => runs }),
    images: images.filter(({ machineId }) => machineId === machine.id),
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
  const control = yield* Control;
  const { id: memberId } = yield* Member;

  yield* control`
    update machines set name = ${name}
    where id = ${id} and member_id = ${memberId} and removed_at is null
  `;
});

export const share = Effect.fn("machines.share")(function* (id: string, shared: boolean) {
  const control = yield* Control;
  const { id: memberId } = yield* Member;
  const now = yield* Clock.currentTimeMillis;

  if (shared) {
    yield* nameMyself;
  }
  yield* control`
    update machines set shared_at = ${shared ? now : null}
    where id = ${id} and member_id = ${memberId} and removed_at is null
  `;
});

export const remove = Effect.fn("machines.remove")(function* (id: string) {
  const control = yield* Control;
  const { id: memberId } = yield* Member;
  const now = yield* Clock.currentTimeMillis;

  const removed = yield* control`
    update machines set removed_at = ${now}
    where id = ${id} and member_id = ${memberId} and removed_at is null
    returning id
  `;

  if (removed.length > 0) {
    yield* recordImages(id, []);
    yield* Effect.flatMap(Online, ({ end }) => end(id));
  }
});
