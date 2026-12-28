import { Effect, Option, Result, Schema, Stream } from "effect";
import { SqlClient } from "effect/sql";

import { upload } from "#files/uploads.ts";
import { Member } from "#member/member.ts";
import { askThem, type Build, buildIn, countTry, setLookedAt, setState } from "#nooks/builds.ts";
import type { SampleResult } from "#nooks/check.ts";
import { moveToLive } from "#nooks/building.ts";
import { NookDatabases } from "#nooks/databases.ts";
import { pageOf, readDraft } from "#nooks/draft.ts";
import { lookAtNook } from "#nooks/looking.ts";
import type { Answer } from "#nooks/looking-program.ts";
import { publishNook, tryNook } from "#nooks/publishing.ts";
import { wasPublishedBy } from "#nooks/versions.ts";
import { type View, View as ViewSchema } from "#nooks/views.ts";
import { makeTool, text, type ToolContext, ToolFailed } from "./tool.ts";

const longestResult = 1500;
const mostViews = 6;

const cut = (json: string) =>
  json.length > longestResult ? `${json.slice(0, longestResult)}… (cut off)` : json;

const buildHere = Effect.fnUntraced(function* (threadId: string) {
  return yield* Option.match(yield* Effect.orDie(buildIn(threadId)), {
    onNone: () => Effect.die(new Error("This thread isn't building a nook")),
    onSome: Effect.succeed,
  });
});

const draftOf = Effect.fnUntraced(function* (build: Build, withSamples: boolean) {
  const { files, samples } = yield* readDraft(build.nookId);

  if (withSamples && Result.isFailure(samples)) {
    return yield* new ToolFailed({ message: samples.failure });
  }
  return {
    files,
    samples: withSamples && Result.isSuccess(samples) ? samples.success : [],
    offer: build.offer ?? undefined,
  };
});

const refuseUnlessBuilding = ({ state }: Build) =>
  state === "building"
    ? Effect.void
    : new ToolFailed({
        message:
          "You're not working on this nook now. It's deleted, or it's being changed in another thread. Say so.",
      });

const gone = () => new ToolFailed({ message: "This nook was deleted, so stop here." });

const listed = (title: string, lines: ReadonlyArray<string>) =>
  lines.length === 0 ? [] : [`${title}\n${lines.map((line) => `- ${line}`).join("\n")}`];

const shownCall = (result: SampleResult) =>
  `${result.name}(${cut(JSON.stringify(result.input))}) ${
    "failed" in result
      ? `failed: ${result.failed}`
      : `returned ${cut(JSON.stringify(result.returned))}`
  }`;

const failedSamples = (results: ReadonlyArray<SampleResult>) =>
  listed(
    "Calls in samples.json that failed:",
    results.filter((result) => "failed" in result).map(shownCall),
  );

const withSamples = Schema.Boolean.annotate({
  description:
    "Whether to run the calls in samples.json first. Otherwise it has only the data that's really in it, which is none for a new nook.",
});

export const checkNook = makeTool({
  name: "nook__check",
  description:
    "Checks the draft: types, lint, SQL, look and migrations, on a copy of the nook's data. Then runs calls you give, in order, to see what the functions do. Every check starts again from the real data.",
  parameters: Schema.Struct({
    samples: withSamples,
    calls: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        input: Schema.fromJsonString(Schema.Json).annotate({
          description: 'Its input as JSON, like {"title":"Bread"}.',
        }),
      }),
    ),
  }),
  replay: "safe",
  run: ({ samples: wanted, calls }, { threadId }) =>
    Effect.gen(function* () {
      const build = yield* buildHere(threadId);
      const { id: memberId } = yield* Member;
      const { files, samples, offer } = yield* draftOf(build, wanted);
      const { problems, results } = yield* tryNook(build.nookId, memberId, {
        files,
        offer,
        calls: [...samples, ...calls],
      }).pipe(Effect.catchTag("NoSuchNook", gone));

      yield* countTry(threadId, problems.length === 0);

      return text(
        [
          ...(problems.length === 0 ? ["No problems."] : listed("Problems:", problems)),
          ...failedSamples(results.slice(0, samples.length)),
          ...listed("Calls:", results.slice(samples.length).map(shownCall)),
        ].join("\n\n"),
      );
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});

const stepInWords = (step: NonNullable<View["steps"]>[number]) => {
  switch (step.do) {
    case "tap":
      return `tapping ${step.on}`;
    case "fill":
      return `filling in ${step.on}`;
    case "press":
      return `pressing ${step.key}`;
    case "scroll":
      return `scrolling to ${step.to}`;
    case "back":
      return "going back";
  }
};

const viewInWords = ({ screen, dark, path, steps = [] }: View) =>
  [
    screen,
    ...(dark === true ? ["dark"] : []),
    ...(path === undefined ? [] : [path]),
    ...(steps.length === 0 ? [] : [`after ${steps.map(stepInWords).join(", ")}`]),
  ].join(", ");

const measuredInWords = ({ measured, errors, notDone }: Extract<Answer, { type: "seen" }>) =>
  [
    ...(notDone === undefined ? [] : [`The steps stopped: ${notDone}.`]),
    ...listed("Errors:", errors),
    `${measured.words} words, smallest text ${measured.smallestText} px, ${measured.height} px tall.`,
    ...(measured.tooWide > 0 ? [`${measured.tooWide} px too wide for the screen.`] : []),
    ...(
      [
        ["Too small to tap", measured.tooSmallToTap],
        ["Hard to read", measured.hardToRead],
        ["Words broken in two", measured.brokenInTwo],
        ["Cut off", measured.cutOff],
        ["On top of each other", measured.onTopOfEachOther],
      ] as const
    ).flatMap(([what, found]) => (found.length === 0 ? [] : [`${what}: ${found.join(", ")}.`])),
  ].join("\n");

const shownView = Effect.fnUntraced(function* (view: View, answer: Answer, index: number) {
  const title = `${index + 1}. ${viewInWords(view)}`;

  if (answer.type === "unseen") {
    return text(`${title}\nCouldn't be seen: ${answer.why}`);
  }
  const picture = yield* upload(Stream.make(answer.picture), "image/png");

  return [
    ...text(`${title}\n${measuredInWords(answer)}`),
    { type: "file" as const, ...picture, name: `${index + 1}.png` },
  ];
});

export const lookAt = makeTool({
  name: "nook__look",
  description:
    "Opens the draft in a real browser and returns pictures of it, with what can be measured. Each view starts fresh from the same data, and can take steps first, the way a person would.",
  parameters: Schema.Struct({
    samples: withSamples,
    views: Schema.Array(ViewSchema).check(Schema.isMinLength(1), Schema.isMaxLength(mostViews)),
  }),
  replay: "safe",
  run: ({ samples: wanted, views }, { threadId }) =>
    Effect.gen(function* () {
      const build = yield* buildHere(threadId);
      const { id: memberId } = yield* Member;
      const { files, samples, offer } = yield* draftOf(build, wanted);
      const looked = yield* lookAtNook(build.nookId, memberId, {
        files,
        offer,
        calls: samples,
        views,
      }).pipe(
        Effect.catchTag("NoSuchNook", gone),
        Effect.catchTag("CantLook", ({ why }) => Effect.succeed(why)),
      );

      if (typeof looked === "string") {
        yield* setLookedAt(threadId, pageOf(files));

        return text(`${looked} You can't look at it this time, so go by nook__check.`);
      }
      const { problems, results, seen } = looked;

      if (problems.length > 0) {
        yield* countTry(threadId, false);
      }

      if (seen.length > 0) {
        yield* setLookedAt(threadId, pageOf(files));
      }
      const shown = yield* Effect.forEach(views.slice(0, seen.length), (view, index) => {
        const answer = seen[index];

        return answer === undefined ? Effect.succeed([]) : shownView(view, answer, index);
      });
      const first = [...listed("Problems:", problems), ...failedSamples(results)].join("\n\n");

      return [...(first === "" ? [] : text(first)), ...shown.flat()];
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});

const publishedBefore = Effect.fnUntraced(function* (
  nookId: string,
  { threadId, callId }: ToolContext,
) {
  const { open } = yield* NookDatabases;

  return yield* Effect.provideService(
    wasPublishedBy(threadId, callId),
    SqlClient.SqlClient,
    yield* open(nookId),
  );
}, Effect.scoped);

const refused = (threadId: string, message: string) =>
  Effect.andThen(countTry(threadId, false), new ToolFailed({ message }));

const published = "Published. What you say now is sent to them, with the link.";

export const publish = makeTool({
  name: "nook__publish",
  description:
    "Puts the draft in use, after the same checks as nook__check. Refuses if the page changed since you last looked at it, or if notes.md is as it was.",
  parameters: Schema.Struct({
    summary: Schema.String.annotate({
      description: "What it does or what changed, in a few words.",
    }),
    nothing_to_note: Schema.optionalKey(Schema.Boolean).annotate({
      description: "True if this change leaves nothing to add to notes.md.",
    }),
  }),
  replay: "safe",
  run: ({ summary, nothing_to_note: nothingToAdd = false }, context) =>
    Effect.gen(function* () {
      const { threadId, callId } = context;
      const build = yield* buildHere(threadId);
      const { id: memberId } = yield* Member;

      if (yield* publishedBefore(build.nookId, context)) {
        yield* setState(threadId, "published");
        return text(published);
      }
      yield* refuseUnlessBuilding(build);
      yield* refuseUnlessBuilding(build);
      const { files, offer } = yield* draftOf(build, false);

      if (pageOf(files) !== build.lookedAt) {
        return yield* refused(
          threadId,
          "The page has changed since you last looked. Use nook__look first.",
        );
      }
      yield* publishNook(build.nookId, memberId, {
        files,
        offer,
        summary,
        nothingToAdd,
        basedOn: build.baseVersion ?? undefined,
        threadId,
        callId,
      }).pipe(
        Effect.catchTags({
          NoSuchNook: gone,
          CantPublish: ({ problems }) =>
            refused(threadId, listed("Not published:", problems).join("")),
          OtherVersion: () =>
            Effect.andThen(
              moveToLive(build),
              refused(
                threadId,
                "Not published: they put another version in use while you worked. Your draft has its files now, so make your change on those.",
              ),
            ),
        }),
      );
      yield* setState(threadId, "published");

      return text(published);
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});

export const ask = makeTool({
  name: "nook__ask",
  description:
    "Asks the owner one question in the chat they asked from, and ends your turn. Their answer comes here as a message. Only for what you can't find out and would build differently for.",
  parameters: Schema.Struct({ question: Schema.String }),
  replay: "safe",
  endsTurn: true,
  run: ({ question }, { threadId }) =>
    Effect.gen(function* () {
      const build = yield* buildHere(threadId);

      if (build.state !== "asking") {
        yield* refuseUnlessBuilding(build);
        yield* askThem(build, question);
      }

      return text("Asked.");
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});
