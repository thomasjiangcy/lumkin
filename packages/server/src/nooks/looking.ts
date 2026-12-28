import { join } from "node:path";

import { DateTime, Duration, Effect, Option } from "effect";

import { startProgram, Stopped } from "#programs.ts";
import { ownersZone } from "#settings.ts";
import { runtime } from "#unpacked.ts";
import { dateLocales, ownersLanguage } from "#words.ts";
import { CantLook, NookBrowser } from "./browser.ts";
import { callerCalled, todayHere } from "./calls.ts";
import type { Built, Files, SampleCall } from "./check.ts";
import { composePage } from "./compose.ts";
import type { Offer } from "./look.ts";
import type { Answer, Ask, Start } from "./looking-program.ts";
import { usableNook } from "./nooks.ts";
import { part } from "./parts.ts";
import { tryNook } from "./publishing.ts";
import type { View } from "./views.ts";

const longestView = Duration.seconds(20);
const longestStop = Duration.seconds(10);

const zoneHere = Effect.map(ownersZone, (zone) =>
  Option.match(DateTime.zoneMakeNamed(zone), { onNone: () => "UTC", onSome: ({ id }) => id }),
);

export const lookThrough = Effect.fn("nooks.lookThrough")(function* ({
  name,
  files,
  built: { program, page, functions, look },
  folder,
  data,
  views,
  callerId,
  within = longestView,
}: {
  readonly name: string;
  readonly files: Files;
  readonly built: Built;
  readonly folder: string;
  readonly data: string;
  readonly views: ReadonlyArray<View>;
  readonly callerId: string;
  readonly within?: Duration.Duration;
}) {
  const { ready, oneAtATime } = yield* NookBrowser;
  const executable = yield* ready(callerId);
  const language = yield* ownersLanguage;
  const html = yield* composePage({ name, page, css: files["page.css"] ?? "", look, language });
  const [preview, measure] = yield* Effect.all([part("preview.js"), part("measure.js")]);

  return yield* Effect.gen(function* () {
    const { ask } = yield* startProgram<Start, Ask, Answer>("nook-look", {
      runtime: yield* runtime,
      executable,
      folder,
      data,
      page: html,
      preview: preview.toString(),
      measure: measure.toString(),
      functions,
      timeZone: yield* zoneHere,
      locale: dateLocales[language],
      asking: {
        program,
        caller: yield* callerCalled({ id: callerId, through: "page" }),
        today: yield* todayHere,
      },
    });

    return yield* Effect.forEach(views, (view) =>
      ask({ view, within: Duration.toMillis(within) }).pipe(
        Effect.timeout(Duration.sum(within, longestStop)),
        Effect.filterOrFail(
          (answer): answer is Answer => answer.type !== "ready",
          () => new Stopped({ message: "It answered out of turn" }),
        ),
      ),
    );
  }).pipe(
    Effect.scoped,
    Effect.tapError(({ message }) => Effect.logWarning(`Couldn't look at a nook: ${message}`)),
    Effect.mapError(() => new CantLook({ why: "The browser couldn't start, or it stopped." })),
    (looking) => oneAtATime.withPermit(looking),
  );
});

export const lookAtNook = Effect.fn("nooks.look")(function* (
  id: string,
  callerId: string,
  {
    views,
    within,
    ...draft
  }: {
    readonly files: Files;
    readonly offer?: Offer | undefined;
    readonly calls?: ReadonlyArray<SampleCall>;
    readonly views: ReadonlyArray<View>;
    readonly within?: Duration.Duration;
  },
) {
  const { name } = yield* usableNook(id, callerId, "change");
  const { newFolder } = yield* NookBrowser;
  const folder = yield* newFolder;
  const data = join(folder, "data.db");
  const { problems, built, results } = yield* tryNook(id, callerId, draft, data);

  if (built === undefined) {
    return { problems, results, seen: [] };
  }
  const seen = yield* lookThrough({
    name,
    files: draft.files,
    built,
    folder,
    data,
    views,
    callerId,
    ...(within && { within }),
  });

  return { problems, results, seen };
}, Effect.scoped);
