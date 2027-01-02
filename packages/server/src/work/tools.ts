import { Context, Duration, Effect, Option, Schema } from "effect";
import type { SqlClient } from "effect/sql";

import { OtherLook, Look, Shows } from "@lumkin/api/work.ts";
import { Environment, run } from "#environment/environment.ts";
import type { FileStore } from "#files/store.ts";
import type { Member } from "#member/member.ts";
import type { Search } from "#search/search.ts";
import { currentTime } from "#tools/current-time.ts";
import { editFile } from "#tools/edit-file.ts";
import { grepOutput } from "#tools/grep-output.ts";
import { readFile } from "#tools/read-file.ts";
import { readOutput } from "#tools/read-output.ts";
import { type RegisteredTool, withContext } from "#tools/registry.ts";
import { shell } from "#tools/shell.ts";
import { makeTool, noArguments, text, ToolFailed } from "#tools/tool.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import type { Updates } from "#updates.ts";
import { webFetch } from "#tools/web-fetch.ts";
import { webSearch } from "#tools/web-search.ts";
import { writeFile } from "#tools/write-file.ts";
import { type NewChange, record, workIn } from "./changes.ts";
import { GitHub, Repository } from "./github.ts";
import { goBack, isPiece, lastSaid, say, startPiece } from "./pieces.ts";
import { committed } from "./pull-request.ts";
import { WorkVms } from "./vms.ts";
import { placeOf } from "./workspace.ts";

const largestDrawing = 200_000;
const shownOutput = 20_000;
const runsFor = Duration.seconds(240);

const texts = (description: string) =>
  Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description });

const did = Schema.String.annotate({
  description: "What changed, in a few plain words, for the history. Such as: Moved the total up",
});

const changed = Schema.Array(Schema.String).annotate({
  description: "The ids of the parts that are new or different. Empty for a first drawing.",
});

const failed = (message: string) => new ToolFailed({ message });

const note = makeTool({
  name: "work__note",
  description:
    "Writes down what this piece of work is for, what's settled and what's still open. They see it at once. Only give what's new.",
  parameters: Schema.Struct({
    name: Schema.optionalKey(Schema.String).annotate({
      description: "Two to four words, with a capital only at the start.",
    }),
    purpose: Schema.optionalKey(Schema.String).annotate({
      description: "What it's for, in one sentence, in their words where you can.",
    }),
    notes: texts("Things worth keeping that aren't decisions."),
    decided: texts("What they settled, one short sentence each."),
    questions: texts("What still needs their answer, one short question each."),
    answered: Schema.optionalKey(
      Schema.Array(Schema.Struct({ question: Schema.Int, decided: Schema.String })),
    ).annotate({ description: "Open questions they answered, by number, and what was decided." }),
    remove: texts("Notes, decisions or questions that no longer hold, word for word."),
  }),
  replay: "unsafe",
  run: (args, { threadId }) =>
    Effect.gen(function* () {
      const { open } = yield* Effect.orDie(workIn(threadId));
      const unknown = args.answered?.find(
        ({ question }) => !open.some(({ id }) => id === question),
      );

      if (unknown !== undefined) {
        return yield* failed(`There's no open question ${unknown.question}.`);
      }
      const all = (
        kind: "noted" | "decided" | "asked" | "dropped",
        said: ReadonlyArray<string> = [],
      ) => said.map((text): NewChange => ({ kind, data: { text } }));

      yield* Effect.orDie(
        record(threadId, [
          ...all("dropped", args.remove),
          ...(args.name === undefined
            ? []
            : [{ kind: "named" as const, data: { name: args.name } }]),
          ...(args.purpose === undefined
            ? []
            : [{ kind: "meant" as const, data: { text: args.purpose } }]),
          ...all("noted", args.notes),
          ...all("decided", args.decided),
          ...all("asked", args.questions),
          ...(args.answered ?? []).map(({ question, decided }) => ({
            kind: "settled" as const,
            data: { open: question, as: decided },
          })),
        ]),
      );
      return text("Written down.");
    }),
});

const draw = makeTool({
  name: "work__draw",
  description:
    "Draws the work, as a sketch or a mockup, in place of what was on the screen. For a small change to what's there, use work__change.",
  parameters: Schema.Struct({
    look: Look,
    shows: Shows.annotate({
      description:
        "screen for an app or page, document for text, example for a command, request or data, evidence for what happens or was measured.",
    }),
    html: Schema.String.check(Schema.isMaxLength(largestDrawing)),
    css: Schema.String.check(Schema.isMaxLength(largestDrawing)),
    changed,
    did,
  }),
  replay: "unsafe",
  run: (drawing, { threadId }) =>
    Effect.as(
      Effect.orDie(record(threadId, [{ kind: "drew", data: drawing }])),
      text("They can see it now."),
    ),
});

const Edits = Schema.optionalKey(
  Schema.Array(Schema.Struct({ oldText: Schema.String, newText: Schema.String })),
);

type Edit = { readonly oldText: string; readonly newText: string };

const edited = Effect.fnUntraced(function* (
  what: string,
  before: string,
  edits: ReadonlyArray<Edit> = [],
) {
  let now = before;

  for (const { oldText, newText } of edits) {
    const times = oldText === "" ? 0 : now.split(oldText).length - 1;
    const start = oldText.slice(0, 200);

    if (times !== 1) {
      return yield* failed(
        times === 0
          ? `The ${what} doesn't have this text: ${start}`
          : `The ${what} has this text ${times} times, so give more of what's around it: ${start}`,
      );
    }
    now = now.replace(oldText, () => newText);
  }
  return now;
});

const change = makeTool({
  name: "work__change",
  description:
    "Changes part of the drawing on the screen by replacing exact text, each found only once. It can also turn a sketch into a mockup or back, offer other looks to choose from, or keep the one they chose.",
  parameters: Schema.Struct({
    html: Edits,
    css: Edits,
    more_css: Schema.optionalKey(Schema.String).annotate({ description: "CSS to add at the end." }),
    look: Schema.optionalKey(Look),
    looks: Schema.optionalKey(Schema.Array(OtherLook).check(Schema.isMaxLength(3))).annotate({
      description:
        "Up to three other looks for the same drawing, each a short name and the CSS it adds. They flip between them.",
    }),
    keep: Schema.optionalKey(Schema.String).annotate({
      description: "The name of the other look they chose. The rest go away.",
    }),
    changed,
    did,
  }),
  replay: "unsafe",
  run: (args, { threadId }) =>
    Effect.gen(function* () {
      const { drawing } = yield* Effect.orDie(workIn(threadId));

      if (drawing === null) {
        return yield* failed("Nothing is drawn yet. Use work__draw.");
      }
      const kept = drawing.looks.find(({ name }) => name === args.keep);

      if (args.keep !== undefined && kept === undefined) {
        return yield* failed(`There's no look called ${args.keep}.`);
      }
      const html = yield* edited("HTML", drawing.html, args.html);
      const css = yield* edited("CSS", drawing.css, args.css);
      const now = {
        look: args.look ?? drawing.look,
        html,
        css: [css, args.more_css, kept?.css].filter((part) => part !== undefined).join("\n"),
      };
      const isSame =
        now.look === drawing.look && now.html === drawing.html && now.css === drawing.css;

      yield* Effect.orDie(
        record(threadId, [
          ...(isSame && kept === undefined
            ? []
            : [
                {
                  kind: "drew" as const,
                  data: { ...now, shows: drawing.shows, changed: args.changed, did: args.did },
                },
              ]),
          ...(args.looks === undefined
            ? []
            : [{ kind: "offered" as const, data: { looks: args.looks } }]),
        ]),
      );
      return text("They can see it now.");
    }),
});

const output = Effect.fnUntraced(function* (threadId: string, command: string, done: string) {
  const result = yield* run(command, { timeout: runsFor, maxOutputBytes: shownOutput }).pipe(
    Effect.mapError(({ message }) => failed(message)),
  );
  const printed = [result.stdout, result.stderr]
    .map((part) => part.trimEnd())
    .filter((part) => part !== "")
    .join("\n");
  const ended = result.timedOut
    ? "It was stopped after 4 minutes."
    : `Exit code ${result.exitCode ?? "none"}.`;

  yield* Effect.orDie(
    record(threadId, [{ kind: "ran", data: { command, path: null, output: printed, did: done } }]),
  );
  return text(`${printed}\n[${ended} They can see this now.]`);
});

const running = makeTool({
  name: "work__run",
  description:
    "Puts the real thing on the screen: a website as it runs, or a command with what it really prints. For a website, the command has to keep running and listen on $HOST:$PORT. For anything else you only want to know yourself, use workspace__shell.",
  parameters: Schema.Struct({
    command: Schema.String,
    site: Schema.Boolean.annotate({ description: "Whether the command serves a website." }),
    path: Schema.optionalKey(Schema.String.check(Schema.isStartingWith("/"))).annotate({
      description: "The page of the website to open. Default /",
    }),
    did,
  }),
  replay: "unsafe",
  run: ({ command, site, path = "/", did }, { threadId }) =>
    Effect.gen(function* () {
      if (!site) {
        return yield* output(threadId, command, did);
      }
      const { open } = yield* WorkVms;

      yield* open(yield* placeOf(threadId), { command, path }, { again: true }).pipe(
        Effect.mapError(({ message }) => failed(message)),
      );
      yield* Effect.orDie(
        record(threadId, [{ kind: "ran", data: { command, path, output: null, did } }]),
      );
      return text("It answers, and they can use it now.");
    }),
});

const lines = (description: string) => Schema.Array(Schema.String).annotate({ description });

const useRepository = makeTool({
  name: "work__use_repository",
  description:
    "Lets this piece work on one GitHub repository of theirs, private ones included, and open a pull request in it. Use it before cloning. If GitHub isn't connected for it yet, a button to connect appears on their screen.",
  parameters: Schema.Struct({
    repository: Repository.annotate({
      description: "owner/name, as they gave it or as it is in an address they gave.",
    }),
  }),
  replay: "unsafe",
  run: ({ repository }, { threadId }) =>
    Effect.gen(function* () {
      const work = yield* Effect.orDie(workIn(threadId));

      if (work.repository !== null && work.repository !== repository) {
        return yield* failed(
          `This piece already works on ${work.repository}. Use work__start for another repository.`,
        );
      }
      const { canUse } = yield* GitHub;
      const ready = yield* canUse(repository).pipe(
        Effect.mapError(({ message }) => failed(message)),
      );

      yield* Effect.orDie(
        record(threadId, [
          { kind: ready ? "uses-repository" : "needs-repository", data: { repository } },
        ]),
      );
      return text(
        ready
          ? `Ready. Clone it with: git clone https://github.com/${repository}.git .`
          : `Not connected yet. They see a Connect GitHub button now. End your turn by saying in one sentence what you need it for and that they should pick ${repository}. You hear from them when it's done.`,
      );
    }),
});

const handOver = makeTool({
  name: "work__hand_over",
  description:
    "Hands over work that runs, for them to judge. Each line is one short, plain sentence.",
  parameters: Schema.Struct({
    eye: lines("What only they can judge, and what to do to see it."),
    checked: lines("What you ran or tried yourself, and how it came out."),
    unsure: lines("What you couldn't check. If you truly checked everything, say how.").check(
      Schema.isMinLength(1),
    ),
    pull_request: Schema.optionalKey(
      Schema.Struct({
        title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
          description: "What it does, as the repository's own pull requests put it.",
        }),
        description: Schema.String.check(Schema.isMaxLength(20_000)).annotate({
          description:
            "Short Markdown: what changed and why, how it was tested, and what isn't known.",
        }),
      }),
    ).annotate({
      description:
        "Only when this piece uses a repository and the work is committed. They see the title and a button that opens it.",
    }),
  }),
  replay: "unsafe",
  run: ({ pull_request, ...args }, { threadId }) =>
    Effect.gen(function* () {
      const { front, repository } = yield* Effect.orDie(workIn(threadId));

      if (front !== "running") {
        return yield* failed("Show it working first, with work__run.");
      }
      if (pull_request !== undefined && repository === null) {
        return yield* failed("This piece has no repository. Use work__use_repository first.");
      }
      const prepared =
        pull_request === undefined
          ? []
          : [
              {
                kind: "prepared" as const,
                data: { ...pull_request, commit: yield* committed.pipe(Effect.mapError(failed)) },
              },
            ];

      yield* Effect.orDie(record(threadId, [{ kind: "handed-over", data: args }, ...prepared]));
      return text(
        pull_request === undefined
          ? "Handed over."
          : "Handed over. They can open the pull request when they're happy with it.",
      );
    }),
});

const back = makeTool({
  name: "work__back",
  description:
    "Brings back the drawing from before this one. It doesn't change files: use git for that.",
  parameters: noArguments,
  replay: "unsafe",
  run: (_, { threadId }) =>
    Effect.gen(function* () {
      const found = yield* Effect.orDie(goBack(threadId));

      if (Option.isNone(found)) {
        return yield* failed("There's no earlier drawing.");
      }
      return text(`Back to: ${found.value.did}\n\n${found.value.html}\n\n${found.value.css}`);
    }),
});

const start = makeTool({
  name: "work__start",
  description:
    "Starts a piece of work of its own for something that isn't part of this one. They stay here, and find it under All work.",
  parameters: Schema.Struct({
    words: Schema.String.annotate({ description: "What they said about it, in their words." }),
  }),
  replay: "unsafe",
  run: ({ words }, { threadId }) =>
    Effect.gen(function* () {
      const piece = yield* startPiece();

      yield* say(piece, words);
      yield* record(threadId, [{ kind: "started", data: { piece } }]);
      return text("Started. Say so in a few words, and carry on here.");
    }).pipe(Effect.orDie),
});

const open = makeTool({
  name: "work__open",
  description:
    "Takes them to another piece of work, and passes on what they just said, when it belongs there and not here.",
  parameters: Schema.Struct({
    piece: Schema.String.annotate({ description: "Its id, from the list." }),
  }),
  replay: "unsafe",
  endsTurn: true,
  run: ({ piece }, { threadId }) =>
    Effect.gen(function* () {
      if (piece === threadId || !(yield* Effect.orDie(isPiece(piece)))) {
        return yield* failed("That isn't one of their other pieces of work.");
      }
      const words = yield* Effect.orDie(lastSaid(threadId));

      if (words !== null) {
        yield* Effect.orDie(say(piece, words));
      }
      yield* Effect.orDie(record(threadId, [{ kind: "sent-on", data: { piece } }]));
      return text("They're there now.");
    }),
});

export type WorkServices =
  | FileStore
  | GitHub
  | Member
  | Search
  | SqlClient.SqlClient
  | Updates
  | Wakeup;

export const toolsForWork = (
  environment: typeof Environment.Service,
  services: Context.Context<WorkServices>,
): ReadonlyArray<RegisteredTool> => {
  const all = Context.add(services, Environment, environment);

  return [
    withContext(note, all),
    withContext(draw, all),
    withContext(change, all),
    withContext(running, all),
    withContext(useRepository, all),
    withContext(handOver, all),
    withContext(back, all),
    withContext(start, all),
    withContext(open, all),
    withContext(readFile, all),
    withContext(writeFile, all),
    withContext(editFile, all),
    withContext(
      {
        ...shell,
        description:
          "Runs a command with sh in this piece's own virtual machine, in the folder with its files, and returns its output and exit code. Each call starts a new shell, so cd and variables don't carry over.",
      },
      all,
    ),
    withContext(webSearch(false), all),
    webFetch,
    readOutput,
    grepOutput,
    currentTime,
  ];
};
