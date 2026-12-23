import { createHash } from "node:crypto";

import {
  Context,
  Data,
  Duration,
  Effect,
  Equal,
  Layer,
  Option,
  Ref,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { memberIds, operatorId } from "#control/members.ts";
import { Members } from "#member/members.ts";
import { nowConnected } from "#thread/answers.ts";
import { threadsAsking } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import type { FilesKept, Place } from "./kept.ts";
import { notStarted, Places } from "./places.ts";
import type { FileError, FileStore } from "./store.ts";

const backoff = Schedule.min([
  Schedule.exponential(Duration.seconds(1)),
  Schedule.spaced(Duration.minutes(1)),
]);

class OldCopyUnusable extends Data.TaggedError("OldCopyUnusable") {}

type Store = Context.Service.Shape<typeof FileStore>;

type Saved = {
  readonly hash: string;
  readonly size: number;
  readonly store: Store;
  readonly old: Store;
};

const placeWords = (place: Place) =>
  place.kind === "server" ? "on this server" : `in the bucket ${place.name}`;

export const movedResult = (place: Place, old: Place, lost: number) =>
  [
    `The files people send are all kept ${placeWords(place)} now, for the owner and anyone they've invited.`,
    ...(lost > 0
      ? [`Files that couldn't be moved, because the old copy was damaged or missing: ${lost}.`]
      : []),
    `The old copies are still ${placeWords(old)}. Tell the owner, and call connect with "files" to ask whether to delete them.`,
  ].join(" ");

const startedResult = (place: Place) =>
  `The files people send are kept ${placeWords(place)} from now on, for the owner and anyone they've invited. There were none to move.`;

const deletedResult = (place: Place) =>
  `The owner deleted the old copies. Their files are ${placeWords(place)}.`;

const filesOf = Effect.fnUntraced(function* (memberId: string, place: Place, old: Place) {
  const { storeFor } = yield* Places;
  const sql = Context.get(
    yield* Effect.flatMap(Members, ({ open }) => open(memberId)),
    SqlClient.SqlClient,
  );
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ hash: Schema.String, size: Schema.Int }),
    execute: () => sql`select hash, size from files order by created_at, hash`,
  });
  const stores = { store: yield* storeFor(place, memberId), old: yield* storeFor(old, memberId) };

  return (yield* Effect.orDie(find(undefined))).map((file): Saved => ({ ...file, ...stores }));
}, Effect.scoped);

const everyFile = Effect.fnUntraced(function* (place: Place, old: Place) {
  const found = yield* Effect.forEach(yield* Effect.orDie(memberIds), (id) =>
    filesOf(id, place, old),
  );

  return found.flat();
});

const isMoved = ({ hash, size, store }: Saved) =>
  Effect.map(
    store.has(hash),
    Option.exists((there) => there === size),
  );

const checked = <E>(contents: Stream.Stream<Uint8Array, E>, hash: string) =>
  Stream.suspend(() => {
    const read = createHash("sha256");

    return Stream.concat(
      Stream.tap(contents, (chunk) => Effect.sync(() => read.update(chunk))),
      Stream.suspend(() =>
        read.digest("hex") === hash ? Stream.empty : Stream.fail(new OldCopyUnusable()),
      ),
    );
  });

const copy = Effect.fn("files.copy")(function* (
  { hash, store, old }: Saved,
  sent: (bytes: number) => Effect.Effect<void>,
) {
  const contents = old.get(hash).pipe(
    Stream.mapError((error) => (error.reason === "Unavailable" ? error : new OldCopyUnusable())),
    Stream.tap((chunk) => sent(chunk.length)),
  );

  return yield* store.put(checked(contents, hash)).pipe(
    Effect.as(true),
    Effect.catchTag("OldCopyUnusable", () =>
      Effect.as(
        Effect.logWarning("A file couldn't be moved: its old copy is damaged or missing", { hash }),
        false,
      ),
    ),
  );
});

const asOperator = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { open } = yield* Members;

    return yield* Effect.provideContext(effect, yield* open(yield* operatorId));
  }).pipe(Effect.scoped, Effect.orDie);

const cardsChanged = asOperator(
  Effect.gen(function* () {
    yield* Effect.forEach(yield* threadsAsking("files"), threadChanged, { discard: true });
  }),
);

const settle = Effect.fnUntraced(function* (
  from: Exclude<FilesKept, { step: "kept" }>,
  to: FilesKept,
  did: "moved" | "deleted-old",
  result: string,
) {
  const { forget, leave, update } = yield* Places;
  const left = to.step === "kept" && from.old.kind === "bucket" ? from.old.id : null;

  if (left !== null) {
    yield* leave(left);
  }
  yield* Effect.uninterruptible(
    Effect.gen(function* () {
      if (yield* update((now) => (Equal.equals(now, from) ? to : null))) {
        if (left !== null) {
          yield* forget(left);
        }
        yield* asOperator(nowConnected({ kind: "files", did }, result));
      }
    }),
  );
});

const move = Effect.fn("files.move")(function* (kept: Extract<FilesKept, { step: "moving" }>) {
  const { progress } = yield* Places;
  const { place, old } = kept;
  const files = yield* everyFile(place, old);
  const total = files.reduce((sum, { size }) => sum + size, 0);
  let moved = 0;
  let lost = 0;

  yield* Ref.update(progress, (before) => ({ ...before, moved, total }));

  for (const file of files) {
    let sent = 0;

    if (!(yield* isMoved(file))) {
      const copied = yield* copy(file, (bytes) => {
        sent += bytes;
        return Ref.update(progress, (before) => ({ ...before, moved: moved + sent }));
      });

      lost += copied ? 0 : 1;
    }
    moved += file.size;
    yield* Ref.set(progress, { moved, total, stopped: null });
  }

  if (files.length === 0) {
    return yield* settle(kept, { step: "kept", place }, "moved", startedResult(place));
  }
  return yield* settle(
    kept,
    { step: "moved", place, old, files: files.length, size: total, lost },
    "moved",
    movedResult(place, old, lost),
  );
});

const deleteOld = Effect.fn("files.deleteOld")(function* (
  kept: Extract<FilesKept, { step: "moved" | "deleting" }>,
) {
  const { update } = yield* Places;
  const { place, old, lost } = kept;
  const files = yield* everyFile(place, old);
  const moved: Array<Saved> = [];

  for (const file of files) {
    if (yield* isMoved(file)) {
      moved.push(file);
    }
  }
  if (files.length - moved.length > lost) {
    yield* Effect.logWarning("Some files aren't in the new place, so the old copies stay");
    yield* update((now) => (Equal.equals(now, kept) ? { step: "moving", place, old } : null));
    return;
  }
  yield* Effect.forEach(moved, ({ old, hash }) => old.remove(hash), { discard: true });
  yield* settle(kept, { step: "kept", place }, "deleted-old", deletedResult(place));
});

const stopped = Effect.fnUntraced(function* ({ reason, message }: FileError) {
  const { progress } = yield* Places;

  yield* Effect.logWarning("Moving files stopped for now", { reason, message });
  yield* Ref.update(progress, (before) => ({
    ...before,
    stopped: reason === "NoRoom" ? ("no-room" as const) : ("unavailable" as const),
  }));
  yield* cardsChanged;
});

const work = Effect.gen(function* () {
  const { kept, progress } = yield* Places;
  const now = yield* kept;

  yield* Ref.set(progress, notStarted);
  yield* cardsChanged;

  if (now.step === "moving" || now.step === "deleting") {
    yield* (now.step === "moving" ? move(now) : deleteOld(now)).pipe(
      Effect.tapError(stopped),
      Effect.retry(backoff),
    );
  }
}).pipe(Effect.catchCause((cause) => Effect.logError("Couldn't move files", cause)));

export const MovingFiles = Layer.effectDiscard(
  Effect.gen(function* () {
    const { changes } = yield* Places;

    yield* changes.pipe(
      Stream.switchMap(() => Stream.fromEffect(work)),
      Stream.runDrain,
      Effect.forkScoped,
    );
  }),
);
