import type { WAProto } from "baileys";
import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Migration } from "#database/migrator.ts";
import { databaseIn } from "#database/open.ts";

const askedAgainWithin = Duration.weeks(2);

export const migrations: ReadonlyArray<Migration> = [
  {
    name: "0001_sent",
    statements: [
      `create table sent (
        id text primary key,
        content blob not null,
        sent_at integer not null
      ) strict`,
      "create index sent_by_time on sent (sent_at)",
    ],
  },
  {
    name: "0002_timers",
    statements: [
      `create table timers (
        person text primary key,
        seconds integer not null
      ) strict`,
    ],
  },
];

export const sentIn = Effect.fn("whatsapp.sentIn")(function* (
  folder: string,
  { Message }: typeof WAProto,
) {
  const sql = Context.get(
    yield* Layer.build(Layer.fresh(databaseIn(folder, "sent.db", migrations))),
    SqlClient.SqlClient,
  );
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ content: Schema.Uint8Array }),
    execute: (id) => sql`select content from sent where id = ${id}`,
  });

  const findTimer = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ seconds: Schema.Int }),
    execute: (person) => sql`select seconds from timers where person = ${person}`,
  });

  yield* sql`
    delete from sent
    where sent_at < ${(yield* Clock.currentTimeMillis) - Duration.toMillis(askedAgainWithin)}
  `;

  return {
    keep: Effect.fn("whatsapp.keepSent")(function* (id: string, content: WAProto.IMessage) {
      yield* sql`insert into sent ${sql.insert({
        id,
        content: Message.encode(content).finish(),
        sent_at: yield* Clock.currentTimeMillis,
      })} on conflict (id) do nothing`;
    }, Effect.orDie),
    find: (id: string) =>
      find(id).pipe(
        Effect.map(
          Option.match({
            onNone: () => undefined,
            onSome: ({ content }) => Message.decode(content),
          }),
        ),
        Effect.orDie,
        Effect.withSpan("whatsapp.findSent"),
      ),
    keepTimer: Effect.fn("whatsapp.keepTimer")(function* (person: string, seconds: number) {
      yield* sql`insert into timers ${sql.insert({ person, seconds })}
        on conflict (person) do update set seconds = excluded.seconds
        where seconds <> excluded.seconds`;
    }, Effect.orDie),
    timerFor: Effect.fn("whatsapp.timerFor")(function* (person: string) {
      return Option.getOrUndefined(yield* findTimer(person))?.seconds ?? 0;
    }, Effect.orDie),
  };
}, Effect.orDie);
