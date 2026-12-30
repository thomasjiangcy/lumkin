import { Clock, Duration, Effect, Layer, Option, Schedule } from "effect";

import type { Words } from "@lumkin/words/en.ts";
import { inTurn } from "@lumkin/words/in-turn.ts";
import { clearShared, setShared, sharedSetting } from "#control/settings.ts";
import { inTheDay } from "#looks/times.ts";
import { asOperator } from "#member/operator.ts";
import { ownersZone } from "#settings.ts";
import { sayByItself } from "#thread/own-messages.ts";
import { momentIn, ownersLanguage, ownersWords } from "#words.ts";
import { Backups, type Status } from "./backups.ts";
import { suggestBackups } from "./suggesting.ts";
import type { ToldAboutBackups } from "./told.ts";
import { troubleOf } from "./trouble.ts";

const looksEvery = Duration.minutes(1);
const asleep = Duration.toMillis(Duration.minutes(3));
const checksWithin = Duration.toMillis(Duration.days(7));
const settled = Duration.toMillis(Duration.hours(1));
export const promised = Duration.toMillis(Duration.minutes(15));

type On = Extract<Status, { _tag: "On" }>;

export const isBehind = (
  { since, safeUpTo, failure }: Pick<On, "since" | "safeUpTo" | "failure">,
  awakeSince: number,
  now: number,
) =>
  now - Math.max(safeUpTo ?? since, awakeSince) > promised &&
  (safeUpTo !== null || failure !== null);

const why = (words: Words, trouble: ReturnType<typeof troubleOf>) => {
  switch (trouble) {
    case null:
      return words.backupsMoreThanUsual;
    case "not-answering":
      return words.backupsNotAnswering;
    case "key-refused":
      return words.backupsKeyRefused;
    case "bucket-gone":
      return words.backupsBucketGone;
    case "no-room":
      return words.backupsNoRoom;
    case "unreadable":
      return words.backupsUnreadable;
    case "unfinished":
      return words.backupsUnfinished;
  }
};

export const behindText = (
  words: Words,
  trouble: ReturnType<typeof troubleOf>,
  safeUpTo: string | null,
) => {
  const stopped = trouble === "key-refused" || trouble === "bucket-gone";

  return [
    inTurn(words, stopped ? words.backupsStopped : words.backupsBehind, why(words, trouble)),
    safeUpTo === null ? words.backupsNothingYet : words.backupsSafeButNoLater({ time: safeUpTo }),
    trouble === "key-refused"
      ? words.backupsNewKey
      : trouble === "bucket-gone"
        ? words.backupsNewBucket
        : words.backupsKeepTrying,
  ].join("\n\n");
};

const tell = (told: ToldAboutBackups, text: string) =>
  Effect.andThen(sayByItself(text), setShared("backup.told", told));

const tellAbout = Effect.fnUntraced(function* (status: On, awakeSince: number, now: number) {
  const { since, safeUpTo, checkedAt, failure, damaged } = status;
  const words = yield* ownersWords;
  const language = yield* ownersLanguage;
  const zone = yield* ownersZone;
  const said = (time: number) => momentIn(language, time, zone, now);
  const restored = Option.getOrUndefined(yield* sharedSetting("backup.restored"));

  if (restored !== undefined) {
    yield* tell(
      { since, first: true, behind: false, damaged: false, unchecked: false },
      [words.backupsRestored({ time: said(restored) }), words.backupsTellAgain].join("\n\n"),
    );
    yield* clearShared("backup.restored");
    return;
  }
  const told = Option.getOrElse(
    Option.filter(yield* sharedSetting("backup.told"), (each) => each.since === since),
    (): ToldAboutBackups => ({
      since,
      first: false,
      behind: false,
      damaged: false,
      unchecked: false,
    }),
  );
  const behind = isBehind(status, awakeSince, now);
  const unchecked = now - (checkedAt ?? since) > checksWithin && now - awakeSince > settled;

  if (behind && !told.behind) {
    yield* tell(
      { ...told, behind: true },
      behindText(words, troubleOf(failure), safeUpTo === null ? null : said(safeUpTo)),
    );
  } else if (safeUpTo !== null && !behind && !told.first) {
    yield* tell(
      { ...told, first: true, behind: false },
      [words.backupsFirstDone({ time: said(safeUpTo) }), words.backupsOnlyIfWrong].join("\n\n"),
    );
  } else if (safeUpTo !== null && !behind && told.behind) {
    yield* tell({ ...told, behind: false }, words.backupsCaughtUp({ time: said(safeUpTo) }));
  } else if (damaged && !told.damaged) {
    yield* tell({ ...told, damaged: true }, words.backupsDamagedAsk);
  } else if (unchecked && !behind && !told.unchecked) {
    yield* tell(
      { ...told, unchecked: true },
      words.backupsUnchecked({ time: said(checkedAt ?? since) }),
    );
  } else if (!unchecked && told.unchecked) {
    yield* setShared("backup.told", { ...told, unchecked: false });
  }
});

export const tellAboutBackups = Effect.fn("backups.tell")(function* (awakeSince: number) {
  const { status } = yield* Backups;
  const now = yield* Clock.currentTimeMillis;
  const current = yield* status;

  yield* asOperator(
    Effect.gen(function* () {
      if (inTheDay(now, yield* ownersZone) !== now) {
        return;
      }
      yield* current._tag === "On" ? tellAbout(current, awakeSince, now) : suggestBackups(now);
    }),
  );
});

export const TellAboutBackups = Layer.effectDiscard(
  Effect.gen(function* () {
    let awakeSince = yield* Clock.currentTimeMillis;
    let looked = awakeSince;

    const look = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;

      if (now - looked > asleep) {
        awakeSince = now;
      }
      looked = now;
      yield* tellAboutBackups(awakeSince);
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Couldn't tell about the backups", cause)),
    );

    yield* Effect.forkScoped(Effect.repeat(look, Schedule.spaced(looksEvery)));
  }),
);
