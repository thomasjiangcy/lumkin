import { randomUUID } from "node:crypto";

import { Clock, Data, Duration, Effect, Option, Schema, Struct } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import type { Fragment } from "effect/sql/Statement";

import { Held, HeldAction, HeldQuestion, HeldState, ShareAnswer } from "@lumkin/api/held.ts";
import { Id } from "@lumkin/api/ids.ts";
import { ownerId } from "#people.ts";
import { threadChanged } from "#thread/events.ts";
import { addToQueue } from "#thread/queue.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { isQuiet, settledResult } from "./told.ts";

export const timeToUndo = Duration.seconds(5);

export type Action = typeof HeldAction.Type;

export const Question = Schema.Struct({ ...HeldQuestion.fields, resume: Schema.String });

export type Outcome =
  | { readonly state: "done"; readonly link: string | undefined }
  | { readonly state: "dropped" | "outdated" }
  | { readonly state: "failed" | "unsure"; readonly problem: string }
  | { readonly state: "asked"; readonly question: typeof Question.Type };

export class CannotReplace extends Data.TaggedError("CannotReplace")<{}> {}

const encodeAction = Schema.encodeSync(Schema.fromJsonString(HeldAction));
const encodeQuestion = Schema.encodeSync(Schema.fromJsonString(Question));

type State = typeof HeldState.Type;

const unsent: ReadonlyArray<State> = ["waiting", "going", "asked", "failed"];
const stillAsking: ReadonlyArray<State> = ["waiting", "asked", "failed"];
const open: ReadonlyArray<State> = [...unsent, "sending"];
const over: ReadonlyArray<State> = ["done", "dropped", "failed", "unsure", "outdated"];

const Row = Schema.Struct({
  ...Held.fields,
  threadId: Id,
  action: Schema.fromJsonString(HeldAction),
  question: Schema.NullOr(Schema.fromJsonString(Question)),
});

const columns = `held_actions.id, held_actions.thread_id as threadId,
  held_actions.tool_call_id as toolCallId, held_actions.action, held_actions.state,
  held_actions.goes_at as goesAt, held_actions.question, held_actions.answer,
  held_actions.problem, held_actions.link, held_actions.replaced_by as replacedBy,
  held_actions.changed_at as changedAt`;

const rowsWhere = Effect.fnUntraced(function* (where: Fragment) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`
      select ${sql.literal(columns)} from held_actions where ${where} order by created_at, rowid
    `,
  });

  return yield* find(undefined);
});

const forgetUntold = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from queue where kind = 'card-answer' and data ->> 'held' = ${id}`;
});

const tellSettled = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const settled = yield* rowsWhere(sql`id = ${id} and ${sql.in("state", over)}`);

  for (const held of settled) {
    yield* addToQueue(held.threadId, {
      kind: "card-answer",
      data: {
        answered: {
          toolCallId: held.toolCallId,
          answer: "settled",
          result: settledResult(held),
        },
        held: id,
        ...(isQuiet(held) ? { quiet: true } : {}),
      },
    });
  }
});

const change = Effect.fnUntraced(function* (
  id: string,
  from: ReadonlyArray<State>,
  to: State,
  also: Fragment,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const update = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ threadId: Id }),
    execute: (id) => sql`
      update held_actions set state = ${to}, changed_at = ${now}, ${also}
      where id = ${id} and ${sql.in("state", from)}
      returning thread_id as threadId
    `,
  });
  const changed = yield* sql.withTransaction(
    Effect.tap(
      update(id),
      Option.match({
        onNone: () => Effect.void,
        onSome: () => Effect.andThen(forgetUntold(id), tellSettled(id)),
      }),
    ),
  );

  if (Option.isSome(changed)) {
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* threadChanged(changed.value.threadId);
  }
  return Option.isSome(changed);
});

export const hold = Effect.fn("held.hold")(function* (
  { threadId, callId }: { readonly threadId: string; readonly callId: string },
  action: Action,
  replaces?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [before] = yield* rowsWhere(sql`thread_id = ${threadId} and tool_call_id = ${callId}`);

      if (before !== undefined) {
        return before.id;
      }
      const id = randomUUID();

      yield* sql`insert into held_actions ${sql.insert({
        id,
        thread_id: threadId,
        tool_call_id: callId,
        action: encodeAction(action),
        state: "waiting",
        created_at: now,
        changed_at: now,
      })}`;

      if (replaces !== undefined) {
        const replaced = yield* sql`
          update held_actions
          set state = 'replaced', replaced_by = ${id}, goes_at = null, changed_at = ${now}
          where id = ${replaces} and thread_id = ${threadId}
            and ${sql.in("state", [...unsent, "unsure"])}
          returning id
        `;

        if (replaced.length === 0) {
          return yield* new CannotReplace();
        }
        yield* forgetUntold(replaces);
      }
      return id;
    }),
  );
});

export const approve = Effect.fn("held.approve")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const goesAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(timeToUndo);

  return yield* change(
    id,
    ["waiting", "failed"],
    "going",
    sql`goes_at = ${goesAt}, question = null, answer = null, problem = null`,
  );
});

export const undo = Effect.fn("held.undo")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* rowsWhere(sql`id = ${id} and answer is null`);

  return row !== undefined && (yield* change(id, ["going"], "waiting", sql`goes_at = null`));
});

export const drop = Effect.fn("held.drop")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* change(id, unsent, "dropped", sql`goes_at = null, question = null`);
});

type Share = Extract<Action, { readonly kind: "share" }>;

const isShareAnswer = Schema.is(ShareAnswer);

const answerShare = Effect.fnUntraced(function* (id: string, { record }: Share, choice: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  if (record === null || !isShareAnswer(choice)) {
    return false;
  }
  switch (choice) {
    case "always":
      return yield* change(id, ["waiting", "failed"], "asked", sql`answer = null, problem = null`);
    case "back":
      return yield* change(id, ["asked"], "waiting", sql`answer = null`);
    case "calendar":
      if (record.kind !== "event" || record.calendar === null) {
        return false;
      }
  }
  return yield* change(id, ["asked"], "going", sql`goes_at = ${now}, answer = ${choice}`);
});

export const answer = Effect.fn("held.answer")(function* (id: string, choice: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const [row] = yield* rowsWhere(sql`id = ${id}`);

  if (row?.action.kind === "share") {
    return yield* answerShare(id, row.action, choice);
  }
  const offered = row?.question?.choices.some(({ value }) => value === choice) === true;

  return (
    offered && (yield* change(id, ["asked"], "going", sql`goes_at = ${now}, answer = ${choice}`))
  );
});

export const startSending = Effect.fn("held.startSending")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  return yield* Effect.filter(
    yield* rowsWhere(sql`state = 'going' and goes_at <= ${now}`),
    ({ id }) => change(id, ["going"], "sending", sql`goes_at = null`),
  );
});

export const finish = Effect.fn("held.finish")(function* (id: string, outcome: Outcome) {
  const sql = yield* SqlClient.SqlClient;
  const question = outcome.state === "asked" ? encodeQuestion(outcome.question) : null;
  const problem = "problem" in outcome ? outcome.problem : null;
  const link = outcome.state === "done" ? (outcome.link ?? null) : null;
  const answer = outcome.state === "done" ? sql`answer` : null;

  yield* change(
    id,
    ["sending"],
    outcome.state,
    sql`question = ${question}, answer = ${answer}, problem = ${problem}, link = ${link}`,
  );
});

export const stuckSending = Effect.fn("held.stuckSending")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return (yield* rowsWhere(sql`state = 'sending'`)).map(({ id }) => id);
});

export const nextGoes = Effect.fn("held.nextGoes")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const soonest = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ goesAt: Schema.NullOr(Schema.Int) }),
    execute: () => sql`
      select min(at) as goesAt from (
        select goes_at as at from held_actions where state = 'going'
        union all
        select action ->> 'until' from held_actions where ${sql.in("state", stillAsking)}
      )
    `,
  });

  return Option.fromNullOr((yield* soonest(undefined)).goesAt);
});

export const heldIn = Effect.fn("held.in")(function* (
  threadId: string,
  shownBy: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const wanted = sql`thread_id = ${threadId} and (
    ${sql.in("state", open)} or id in (
      select data ->> 'held' from queue where thread_id = ${threadId} and kind = 'card-answer'
    )
    or tool_call_id in (select value from json_each(${JSON.stringify(shownBy)}))
    or id in (select value from json_each(${JSON.stringify(shownBy)}))
  )`;
  const shown = yield* rowsWhere(
    sql`(${wanted}) or replaced_by in (select id from held_actions where ${wanted})`,
  );

  return shown.map(({ question, ...row }) => ({
    ...Struct.omit(row, ["threadId"]),
    question: question === null ? null : Struct.omit(question, ["resume"]),
  }));
});

export const sharesWith = Effect.fn("held.sharesWith")(function* (groupThreadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* rowsWhere(sql`
    action ->> 'kind' = 'share' and action ->> '$.group.threadId' = ${groupThreadId}
  `);

  return rows.flatMap(({ action, ...row }) =>
    action.kind === "share" ? [{ ...row, action }] : [],
  );
});

export const outdate = Effect.fn("held.outdate")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* change(id, unsent, "outdated", sql`goes_at = null, question = null`);
});

export const closePast = Effect.fn("held.closePast")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const past = yield* rowsWhere(
    sql`${sql.in("state", stillAsking)} and action ->> 'until' <= ${now}`,
  );

  yield* Effect.forEach(past, ({ id }) => outdate(id), { discard: true });
});

export const openHeld = Effect.fn("held.open")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* rowsWhere(sql`${sql.in("state", unsent)}`);
});

export const ownerSaidSince = Effect.fn("held.ownerSaidSince")(function* (
  threadId: string,
  toolCallId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const said = yield* sql`
    select 1 from events as said where said.thread_id = ${threadId} and said.type = 'input'
      and said.data ->> 'authorId' = ${yield* ownerId()}
      and said.data ->> 'automationId' is null
      and said.data ->> 'forwardedFrom' is null
      and said.seq > (select max(shown.seq) from events as shown
        where shown.thread_id = ${threadId} and shown.type = 'tool-finished'
          and shown.data ->> 'toolCallId' = ${toolCallId})
      and not exists (select 1 from events as ended where ended.thread_id = ${threadId}
        and ended.type = 'turn-finished' and ended.seq > said.seq)
      and (not exists (select 1 from external_threads where thread_id = ${threadId})
        or exists (select 1 from external_messages as heard
          join external_messages as card on card.external_thread_id = heard.external_thread_id
          join events as shown on shown.id = card.event_id
          where heard.queue_id = said.data ->> 'queueId' and heard.seq > card.seq
            and card.part = 0 and shown.type = 'tool-finished'
            and shown.data ->> 'toolCallId' = ${toolCallId}))
    limit 1
  `;

  return said.length > 0;
});
