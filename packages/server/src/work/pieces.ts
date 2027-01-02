import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { Moment, Piece, Spot } from "@lumkin/api/work.ts";
import { ownerId } from "#people.ts";
import { type Event, readEvents, readTurns, wordsIn } from "#thread/events.ts";
import { waitingInputs } from "#thread/queue.ts";
import { sendMessage, startThread, threadIsWorking } from "#thread/threads.ts";
import { changesIn, record, type Work, workFrom } from "./changes.ts";

const Row = Schema.Struct({ id: Id, createdAt: Schema.Int });

const rows = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`
      select thread_id as id, work_pieces.created_at as createdAt from work_pieces
      order by coalesce(
        (select max(seq) from events where events.thread_id = work_pieces.thread_id), 0) desc,
        work_pieces.created_at desc
    `,
  })(undefined);
});

export const isPiece = Effect.fn("work.isPiece")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`select 1 from work_pieces where thread_id = ${threadId}`;

  return found.length > 0;
});

const pointedAt = ({ id, words }: typeof Spot.Type) =>
  `They were pointing at #${id} in what's on the screen${words === "" ? "" : `, which says: ${words}`}`;

export const say = Effect.fn("work.say")(function* (
  threadId: string,
  text: string,
  { key, spot = null }: { readonly key?: string; readonly spot?: typeof Spot.Type | null } = {},
) {
  yield* sendMessage(
    threadId,
    yield* ownerId(),
    [
      { type: "text", text },
      ...(spot === null ? [] : [{ type: "text" as const, text: pointedAt(spot) }]),
    ],
    key === undefined ? {} : { idempotencyKey: key },
  );
});

export const startPiece = Effect.fn("work.start")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const id = yield* startThread();

      yield* sql`insert into work_pieces ${sql.insert({ thread_id: id, created_at: now })}`;
      return id;
    }),
  );
});

const firstPart = (content: ReadonlyArray<{ readonly type: string; readonly text?: string }>) =>
  wordsIn(content.slice(0, 1));

const isInput = (event: Event): event is Extract<Event, { type: "input" }> =>
  event.type === "input";

const beganWith = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [first] = yield* sql<{ text: string | null }>`
    select data ->> '$.content[0].text' as text from events
    where thread_id = ${threadId} and type = 'input' order by seq limit 1
  `;

  return first?.text ?? "";
});

const saidIn = Effect.fnUntraced(function* (threadId: string) {
  const events = yield* readTurns(threadId, { turns: 1 });
  const waiting = yield* waitingInputs(threadId);
  const last = waiting.at(-1);
  const input = events.findLast(isInput);
  const since = events.slice(input === undefined ? 0 : events.indexOf(input) + 1);
  const answered = since.findLast(
    (event) => event.type === "model-responded" && wordsIn(event.data.content) !== "",
  );
  const finished = new Set(
    since.flatMap((event) => (event.type === "tool-finished" ? [event.data.toolCallId] : [])),
  );
  const call = since.findLast(
    (event) => event.type === "tool-started" && !finished.has(event.data.toolCallId),
  );
  const end = since.findLast(
    (event) => event.type === "run-failed" || event.type === "turn-finished",
  );

  return {
    said:
      last !== undefined
        ? { text: firstPart(last.data.content), at: last.createdAt }
        : input === undefined
          ? null
          : { text: firstPart(input.data.content), at: input.createdAt },
    reply:
      last !== undefined || answered?.type !== "model-responded"
        ? null
        : { text: wordsIn(answered.data.content), at: answered.createdAt },
    doing:
      call?.type === "tool-started"
        ? { name: call.data.name, arguments: call.data.arguments }
        : null,
    failed:
      last === undefined &&
      (end?.type === "run-failed" ||
        (end?.type === "turn-finished" && end.data.reason === "failed")),
  };
});

export const lastSaid = Effect.fn("work.lastSaid")((threadId: string) =>
  Effect.map(saidIn(threadId), ({ said }) => said?.text ?? null),
);

const named = Effect.fnUntraced(function* (id: string) {
  const { name, purpose } = workFrom(yield* changesIn(id));

  return { id, name: name ?? purpose ?? (yield* beganWith(id)) };
});

const pullRequestIn = ({
  repository,
  prepared,
  opened,
}: Pick<Work, "repository" | "prepared" | "opened">) => {
  const shown = prepared ?? opened;

  return repository === null || shown === null
    ? null
    : {
        version: shown.version,
        repository,
        title: shown.title,
        opened: opened === null ? null : { number: opened.number, url: opened.url },
        isBehind: opened !== null && prepared !== null && prepared.commit !== opened.commit,
      };
};

export const readPiece = Effect.fn("work.read")(function* (
  threadId: string,
): Effect.fn.Return<
  typeof Piece.Type,
  Effect.Error<ReturnType<typeof saidIn>>,
  SqlClient.SqlClient
> {
  const { started, sentTo, purpose, missing, repository, prepared, opened, ...work } = workFrom(
    yield* changesIn(threadId),
  );
  const now = yield* saidIn(threadId);
  const began = yield* beganWith(threadId);

  return {
    ...work,
    ...now,
    id: threadId,
    purpose: purpose ?? (began === "" ? (now.said?.text ?? "") : began),
    started:
      started === null || started.at < (now.said?.at ?? 0) ? null : yield* named(started.piece),
    needs: missing === null ? null : "github",
    pullRequest: pullRequestIn({ repository, prepared, opened }),
    sentTo: sentTo === null ? null : { id: sentTo.piece, version: sentTo.version },
    working: yield* threadIsWorking(threadId),
  };
});

const isWorthShowing = ({ name, notes, decided, open, drawing, ran }: Work) =>
  name !== null ||
  notes.length + decided.length + open.length > 0 ||
  drawing !== null ||
  ran !== null;

export const allPieces = Effect.fn("work.all")(function* () {
  const lines = yield* Effect.forEach(yield* rows(), ({ id }) =>
    Effect.gen(function* () {
      const work = workFrom(yield* changesIn(id));
      const working = yield* threadIsWorking(id);
      const isEmpty = !isWorthShowing(work);

      if (isEmpty && (!working || work.sentTo !== null)) {
        return Option.none();
      }
      return Option.some({
        id,
        name: work.name,
        purpose: work.purpose ?? (yield* beganWith(id)),
        open: work.open.at(-1)?.text ?? null,
        front: work.front,
        look: work.drawing?.look ?? null,
        shows: work.drawing?.shows ?? null,
        handedOver: work.handOver !== null,
        pullRequest: work.opened === null ? ("none" as const) : ("opened" as const),
        working,
      });
    }),
  );

  return lines.flatMap(Option.toArray);
});

export const waitingForGitHub = Effect.gen(function* () {
  const all = yield* Effect.forEach(yield* rows(), ({ id }) =>
    Effect.map(changesIn(id), (changes) => ({ id, repository: workFrom(changes).missing })),
  );

  return all.flatMap(({ id, repository }) => (repository === null ? [] : [{ id, repository }]));
});

export const historyOf = Effect.fn("work.history")(function* (threadId: string) {
  const said = (yield* readEvents(threadId, 0)).flatMap(
    (event): ReadonlyArray<typeof Moment.Type> => {
      if (event.type !== "input" && event.type !== "model-responded") {
        return [];
      }
      const text = isInput(event) ? firstPart(event.data.content) : wordsIn(event.data.content);

      return text === ""
        ? []
        : [
            {
              at: event.createdAt,
              who: isInput(event) ? "person" : "lumkin",
              text,
              version: null,
            },
          ];
    },
  );
  const did = (yield* changesIn(threadId)).flatMap((change): ReadonlyArray<typeof Moment.Type> =>
    change.kind === "drew" || change.kind === "ran"
      ? [
          {
            at: change.createdAt,
            who: "lumkin",
            text: change.data.did,
            version: change.kind === "drew" ? change.seq : null,
          },
        ]
      : [],
  );

  return [...said, ...did].toSorted((a, b) => a.at - b.at);
});

export const goBack = Effect.fn("work.goBack")(function* (threadId: string, version?: number) {
  const { drawing, drawings } = workFrom(yield* changesIn(threadId));
  const at = drawings.findIndex((each) => each.version === drawing?.version);
  const to =
    version === undefined ? drawings[at - 1] : drawings.find((each) => each.version === version);

  if (to !== undefined) {
    yield* record(threadId, [{ kind: "went-back", data: { to: to.version } }]);
  }
  return Option.fromUndefinedOr(to);
});
