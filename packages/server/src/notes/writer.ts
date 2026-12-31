import { Clock, Data, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { ask } from "#model/ask.ts";
import { answerOffer, openOffersIn, recordOffers } from "#offers/made.ts";
import { ownerName } from "#people.ts";
import { askedAgain } from "#prompt/asked-again.ts";
import { nextStretch } from "#thread/chat.ts";
import { type Event, readHistory } from "#thread/events.ts";
import { groupWorkspaceOf } from "#thread/kind.ts";
import { withoutRefused } from "#thread/refused.ts";
import { AlreadyDone, doneUpTo, setDone } from "./quiet.ts";
import { ownersZone } from "#settings.ts";
import { comparedWithPrivate, insertNote, type NewNote, relatedNotes } from "./notes.ts";
import { shortId } from "./short-id.ts";
import { embedNotes } from "./vectors.ts";
import {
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
    "notes",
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

const nextIn = Effect.fnUntraced(function* (threadId: string, owner: string) {
  const events = withoutRefused(yield* readHistory(threadId));
  const from = yield* doneUpTo(threadId);
  const stretch = nextStretch(events, owner, threadId, from);
  const last = events.findLast((event) => event.threadId === threadId);

  if (stretch === undefined && last !== undefined && last.seq > from) {
    yield* setDone(threadId, last.seq);
  }

  return { events, from, stretch };
});

export const writeNotes = Effect.fn("notes.write")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const owner = (yield* ownerName()) ?? "The owner";
  const { events, from, stretch } = yield* nextIn(threadId, owner);

  if (stretch === undefined) {
    return;
  }
  const { before, messages, people, upTo } = stretch;

  if (people.length === 0) {
    return yield* setDone(threadId, upTo);
  }
  const older = yield* relatedNotes(
    threadId,
    people.map(({ text }) => text),
    givenIn(events.filter(({ seq }) => seq > from && seq <= upTo)),
  );
  const inGroup = Option.isSome(yield* groupWorkspaceOf(threadId));
  const open = yield* openOffersIn(inGroup ? threadId : null);
  const message = writersMessage({
    owner,
    chat: inGroup ? "A group chat" : `A private chat between ${owner} and Lumkin`,
    zone: yield* ownersZone,
    older,
    open,
    before,
    messages,
  });

  const answer = (text: string) => ask("notes", writersInstructions, text, Written);

  const save = Effect.fnUntraced(function* (written: Written, evenSo: boolean) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const problems: Array<string> = [];

        if ((yield* doneUpTo(threadId)) !== from) {
          return yield* new AlreadyDone();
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
        yield* recordOffers(threadId, written.offers);

        for (const { id, answer } of written.answered) {
          const offer = open.find((each) => shortId(each.id) === id);

          if (offer !== undefined) {
            yield* answerOffer(offer.id, answer);
          }
        }
        yield* setDone(threadId, upTo);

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
  const { stretch } = yield* nextIn(threadId, "");

  if (stretch !== undefined) {
    yield* setDone(threadId, stretch.upTo);
  }
});
