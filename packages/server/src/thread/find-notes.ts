import { Clock, Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { NotesFound } from "#notes/found.ts";
import { closestNotes, newestOf, toldBy } from "#notes/notes.ts";
import type { Claim } from "./claims.ts";
import { appendInTransaction, type Event, wordsIn } from "./events.ts";
import { inPrompt } from "./prompt.ts";

const most = 5;
const recorded = 50;
const closeEnough = 0.3;
const wait = "500 millis";

const unsearched = (events: ReadonlyArray<Event>) => {
  const latest = events.slice(events.findLastIndex(({ type }) => type === "model-responded") + 1);
  const searched = new Set(
    latest.flatMap((event) => (event.type === "notes-found" ? [event.data.messageId] : [])),
  );

  return latest.filter((event) => event.type === "input").filter(({ id }) => !searched.has(id));
};

const alreadyHere = Effect.fnUntraced(function* (kept: ReadonlyArray<Event>) {
  const said = yield* toldBy(kept.flatMap(({ id, type }) => (type === "input" ? [id] : [])));
  const added = kept.flatMap((event) =>
    event.type === "notes-found" ? event.data.added.map(({ id }) => id) : [],
  );
  const results = kept.flatMap((event) =>
    event.type === "tool-finished" ? [wordsIn(event.data.content)] : [],
  );
  const here = new Set([...said, ...added]);

  return {
    added,
    has: (id: string) => here.has(id) || results.some((result) => result.includes(id)),
  };
});

const findFor = Effect.fn("thread.findNotes")(function* (
  threadId: string,
  { id: messageId, data }: Extract<Event, { type: "input" }>,
  events: ReadonlyArray<Event>,
) {
  const started = yield* Clock.currentTimeMillis;
  const { by, closest } = yield* closestNotes(threadId, wordsIn(data.content), wait);
  const here = yield* alreadyHere(inPrompt(events).kept);
  const newest = yield* newestOf(threadId, here.added);
  const updates = newest.filter(({ id }) => !here.has(id));
  const added = [
    ...updates,
    ...closest
      .filter(({ note, score = 1 }) => !note.ended && score > closeEnough)
      .slice(0, most)
      .map(({ note }) => note)
      .filter(({ id }) => !here.has(id) && !updates.some((update) => update.id === id)),
  ];
  const milliseconds = (yield* Clock.currentTimeMillis) - started;

  yield* Effect.annotateCurrentSpan({
    "notes.searched_by": by,
    "notes.closest": closest.length,
    "notes.added": added.length,
    "notes.updated": updates.length,
  });

  return {
    messageId,
    added,
    search: {
      by,
      milliseconds,
      closest: closest.slice(0, recorded).map(({ note: { id }, score }) => ({
        id,
        ...(score === undefined ? {} : { score: Math.round(score * 1000) / 1000 }),
      })),
    },
  } satisfies NotesFound;
});

export const findNotes = Effect.fnUntraced(function* (claim: Claim, events: ReadonlyArray<Event>) {
  const waiting = unsearched(events);

  if (waiting.length === 0) {
    return events;
  }
  const sql = yield* SqlClient.SqlClient;
  const [any] = yield* sql`select 1 from notes limit 1`;

  if (any === undefined) {
    return events;
  }
  const all = [...events];

  for (const message of waiting) {
    const data = yield* findFor(claim.threadId, message, all);

    all.push(yield* appendInTransaction(claim, { type: "notes-found", data }));
  }

  return all;
});
