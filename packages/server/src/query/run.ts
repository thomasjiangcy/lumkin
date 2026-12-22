import * as sea from "node:sea";
import { fileURLToPath } from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Clock, Data, Duration, Effect, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SqlClient } from "effect/sql";

import { ownersZone } from "#automations/automations.ts";
import { everyDate } from "#calendar/events.ts";
import { Answer, Question } from "./answer.ts";

export class QueryFailed extends Data.TaggedError("QueryFailed")<{ readonly message: string }> {}

const program = sea.isSea() ? [] : [fileURLToPath(new URL("../cli/main.ts", import.meta.url))];

const encode = Schema.encodeEffect(Schema.fromJsonString(Question));
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Answer));

export const runQuery = Effect.fn("query.run")(function* (
  threadId: number,
  sql: string,
  within: Duration.Duration = Duration.seconds(10),
) {
  const client = yield* SqlClient.SqlClient;
  const [database] = yield* client<{ readonly file: string }>`
    select file from pragma_database_list where name = 'main'
  `;
  const zone = yield* ownersZone;
  const now = yield* Clock.currentTimeMillis;
  const question = yield* encode({
    file: database?.file ?? "",
    sql,
    zone,
    now,
    calendar: /calendar/i.test(sql) ? yield* everyDate(threadId, zone) : [],
  });
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const said = yield* spawner
    .string(
      ChildProcess.make(process.execPath, [...program, "query"], {
        stdin: Stream.make(new TextEncoder().encode(question)),
        env: {},
        extendEnv: false,
        killSignal: "SIGKILL",
      }),
    )
    .pipe(
      Effect.timeoutOrElse({
        duration: within,
        orElse: () =>
          new QueryFailed({
            message: `It took longer than ${Duration.format(within)}, so it was stopped. Ask for less at once.`,
          }),
      }),
    );
  const answered = yield* decode(said);

  return answered.ok ? { ...answered, zone } : yield* new QueryFailed(answered);
}, Effect.provide(NodeServices.layer));
