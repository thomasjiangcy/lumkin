import { Clock, Data, Effect, Option, type Schema } from "effect";
import { LanguageModel, Prompt } from "effect/ai";
import { SqlClient } from "effect/sql";

import { ownersZone } from "#automations/automations.ts";
import { ownerName } from "#people.ts";
import { type Event, readHistory } from "#thread/events.ts";
import { groupWorkspaceOf } from "#thread/kind.ts";
import { linesIn, nextStretch } from "./chat.ts";
import { comparedWithPrivate, insertNote, type NewNote, relatedNotes } from "./notes.ts";
import { shortId } from "./short-id.ts";
import { embedNotes } from "./vectors.ts";
import {
  askedAgain,
  comparersInstructions,
  comparersMessage,
  type Draft,
  problemWith,
  problemWithUpdate,
  Updates,
  Written,
  writersInstructions,
  writersMessage,
} from "./written.ts";

const answersWithin = "5 minutes";

class Refused extends Data.TaggedError("Refused")<{ readonly problems: ReadonlyArray<string> }> {}

const why = { joins: "joined", changed: "changed", corrected: "wrong" } as const;

const noteFrom = ({ how, replaces, ...draft }: Draft): NewNote | undefined =>
  how === "same"
    ? undefined
    : {
        text: draft.text ?? "",
        mattersWhen: draft.matters_when ?? "",
        messages: draft.from,
        from: draft.true_from ?? undefined,
        until: draft.true_until ?? undefined,
        pinned: draft.pinned === true ? true : undefined,
        replaces: how === "new" ? undefined : { notes: replaces, why: why[how] },
      };

export class AlreadyNoted extends Data.TaggedError("AlreadyNoted") {}

const setNoted = Effect.fnUntraced(function* (threadId: string, upTo: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into noted_threads ${sql.insert({ thread_id: threadId, up_to: upTo })}
    on conflict (thread_id) do update set up_to = excluded.up_to
  `;
});

const notedUpTo = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly upTo: number }>`
    select up_to as upTo from noted_threads where thread_id = ${threadId}
  `;

  return found?.upTo ?? 0;
});

const givenIn = (events: ReadonlyArray<Event>) =>
  events.flatMap((event) => {
    switch (event.type) {
      case "pinned-notes":
        return event.data.notes.map(({ id }) => id);
      case "notes-found":
        return event.data.added.map(({ id }) => id);
      default:
        return [];
    }
  });

const ask = <const Answer extends Schema.Codec<object, Schema.JsonObject>>(
  instructions: string,
  message: string,
  schema: Answer,
) =>
  LanguageModel.generateObject({
    prompt: Prompt.make([
      { role: "system", content: instructions },
      { role: "user", content: message },
    ]),
    schema,
    objectName: "notes",
  }).pipe(
    Effect.timeout(answersWithin),
    Effect.map(({ value }) => value),
  );

const updatePrivateNotes = Effect.fn("notes.updatePrivate")(function* (
  threadId: string,
  owner: string,
  messages: ReadonlyArray<number>,
) {
  const { fresh, privateNotes } = yield* comparedWithPrivate(threadId, messages);

  if (privateNotes.length === 0) {
    return;
  }
  const { notes } = yield* ask(
    comparersInstructions,
    comparersMessage(owner, fresh, privateNotes),
    Updates,
  );
  let written = 0;

  for (const update of notes) {
    const from = fresh.find(({ id }) => shortId(id) === update.shown_by);

    if (from !== undefined && problemWithUpdate(update, privateNotes) === undefined) {
      yield* insertNote(
        threadId,
        {
          text: update.text,
          mattersWhen: update.matters_when,
          messages: from.messages,
          from: update.true_from ?? undefined,
          until: update.true_until ?? undefined,
          replaces: { notes: update.replaces, why: why[update.how] },
        },
        "background",
        true,
      ).pipe(
        Effect.tap(() => Effect.sync(() => (written += 1))),
        Effect.catchTag("NotNoted", () => Effect.void),
      );
    }
  }
  yield* Effect.annotateCurrentSpan({
    "notes.compared": privateNotes.length,
    "notes.written": written,
    "notes.dropped": notes.length - written,
  });
});

export const writeNotes = Effect.fn("notes.write")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* readHistory(threadId);
  const owner = (yield* ownerName()) ?? "The owner";
  const from = yield* notedUpTo(threadId);
  const stretch = nextStretch(linesIn(events, owner), threadId, from);

  if (stretch === undefined) {
    return;
  }
  const { before, messages, people, upTo } = stretch;

  if (people.length === 0) {
    return yield* setNoted(threadId, upTo);
  }
  const older = yield* relatedNotes(
    threadId,
    people.map(({ text }) => text),
    givenIn(events.filter(({ seq }) => seq > from && seq <= upTo)),
  );
  const inGroup = Option.isSome(yield* groupWorkspaceOf(threadId));
  const message = writersMessage({
    owner,
    chat: inGroup ? "A group chat" : `A private chat between ${owner} and Lumkin`,
    zone: yield* ownersZone,
    older,
    before,
    messages,
  });

  const answer = (text: string) => ask(writersInstructions, text, Written);

  const save = Effect.fnUntraced(function* (written: Written, evenSo: boolean) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const problems: Array<string> = [];

        if ((yield* notedUpTo(threadId)) !== from) {
          return yield* new AlreadyNoted();
        }

        for (const [index, draft] of written.notes.entries()) {
          const note = noteFrom(draft);
          const problem =
            problemWith(draft, index, { before, people, older }) ??
            (note === undefined
              ? undefined
              : yield* insertNote(threadId, note, "background").pipe(
                  Effect.as(undefined),
                  Effect.catchTag("NotNoted", (error) => Effect.succeed(error.why)),
                ));

          if (problem !== undefined) {
            problems.push(`Note ${index + 1}: ${problem}`);
          }
        }

        if (problems.length > 0 && !evenSo) {
          return yield* new Refused({ problems });
        }
        yield* setNoted(threadId, upTo);

        return problems;
      }),
    );
  });

  const started = yield* Clock.currentTimeMillis;
  const first = yield* answer(message);
  const { written, dropped, asked } = yield* save(first, false).pipe(
    Effect.map((dropped) => ({ written: first, dropped, asked: 1 })),
    Effect.catchTag("Refused", ({ problems }) =>
      Effect.gen(function* () {
        const second = yield* answer(askedAgain(message, first, problems));

        return { written: second, dropped: yield* save(second, true), asked: 2 };
      }),
    ),
  );

  yield* Effect.annotateCurrentSpan({
    "notes.messages": people.length,
    "notes.older": older.length,
    "notes.written": written.notes.length - dropped.length,
    "notes.dropped": dropped.length,
    "notes.asked": asked,
    "notes.milliseconds": (yield* Clock.currentTimeMillis) - started,
  });
  yield* embedNotes().pipe(Effect.timeout("10 seconds"), Effect.ignore);

  if (inGroup) {
    yield* updatePrivateNotes(
      threadId,
      owner,
      people.map(({ id }) => id),
    ).pipe(
      Effect.catchTags({
        AiError: ({ reason }) =>
          Effect.logWarning(`Couldn't compare a group's notes with private ones: ${reason._tag}`),
        TimeoutError: () =>
          Effect.logWarning("Couldn't compare a group's notes with private ones in time"),
      }),
    );
  }
});

export const skipStretch = Effect.fn("notes.skip")(function* (threadId: string) {
  const lines = linesIn(yield* readHistory(threadId), "");
  const stretch = nextStretch(lines, threadId, yield* notedUpTo(threadId));

  if (stretch !== undefined) {
    yield* setNoted(threadId, stretch.upTo);
  }
});
