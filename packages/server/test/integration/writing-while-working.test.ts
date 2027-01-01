import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect";

import { Database } from "#database/database.ts";
import * as LocalFiles from "#files/local.ts";
import { FileSources } from "#files/sources.ts";
import { personFor } from "#people.ts";
import { notRun, stillRunning, whileWorkingNote } from "#prompt/texts.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent, readEvents, readUnsummarised } from "#thread/events.ts";
import { LoadedFiles } from "#thread/loaded-files.ts";
import { step } from "#thread/step.ts";
import { stoppedResult, stopThread, toWorkers } from "#thread/stops.ts";
import { Summaries } from "#thread/summaries.ts";
import { inProcess, Wakeup } from "#thread/wakeup.ts";
import { work } from "#thread/worker.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { ToolRegistry } from "#tools/registry.ts";
import { makeTool, text } from "#tools/tool.ts";
import { toListeners } from "#updates.ts";
import { WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, rewrites, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, main, NewWorkspace, owner } from "./new-database.ts";
import { addInput, takeInputs } from "./queueing.ts";
import { soon } from "./waiting.ts";

const NewData = Layer.mergeAll(
  inNewDataDirectory(Layer.mergeAll(Database, LocalOutputs.layer, LocalFiles.layer)),
  toListeners,
  toWorkers,
  inProcess,
  Summaries.layerMemory,
  LoadedFiles.layerMemory,
  WithoutModel,
  NewWorkspace,
);

const write = (words: string, authorId: string = owner) =>
  addInput({ threadId: main, data: { authorId, content: text(words) } }).pipe(
    Effect.andThen(Effect.flatMap(Wakeup, ({ wake }) => wake)),
  );

const wordsOf = (content: ReadonlyArray<{ readonly type: string; readonly text?: string }>) =>
  content.map(({ text = "" }) => text).join("");

const said = Effect.map(readEvents(main), (events) =>
  events.flatMap((event) => {
    switch (event.type) {
      case "input":
        return [`wrote ${wordsOf(event.data.content)}`];
      case "model-responded":
        return [
          event.data.content
            .map((part) =>
              part.type === "toolCall"
                ? `calls ${JSON.stringify(part.arguments)}`
                : part.type === "text"
                  ? `says ${part.text}`
                  : "",
            )
            .join(", "),
        ];
      case "tool-started":
        return [`started ${JSON.stringify(event.data.arguments)}`];
      case "tool-finished":
        return [`finished ${wordsOf(event.data.content)}`];
      case "turn-finished":
        return [event.data.reason];
      default:
        return [];
    }
  }),
);

const requests = (url: string) =>
  Effect.map(calls(url), (all) => all.map((each) => JSON.stringify(each)));

const jobs = Effect.gen(function* () {
  const gates = new Map<string, Deferred.Deferred<void>>();
  const begun: Array<string> = [];

  for (const name of ["slow", "slower", "last"]) {
    gates.set(name, yield* Deferred.make<void>());
  }
  const jobs = (execution: "parallel" | "sequential") =>
    makeTool({
      name: execution === "parallel" ? "look" : "change",
      description: "Does a job.",
      parameters: Schema.Struct({ job: Schema.String }),
      replay: "unsafe",
      execution,
      run: ({ job }) =>
        Effect.gen(function* () {
          begun.push(job);
          const gate = gates.get(job);

          if (gate !== undefined) {
            yield* Deferred.await(gate);
          }
          return text(`${job} is done.`);
        }),
    });

  return {
    begun,
    tools: [jobs("parallel"), jobs("sequential")],
    finish: (job: string) => {
      const gate = gates.get(job);

      return gate === undefined ? Effect.die(`No job ${job}`) : Deferred.succeed(gate, undefined);
    },
  };
});

const look = (job: string) => ({ type: "tool_call", name: "look", arguments: { job } });
const change = (job: string) => ({ type: "tool_call", name: "change", arguments: { job } });
const says = (words: string) => ({ type: "text", text: words });

const working = Effect.fnUntraced(function* (rules: ReadonlyArray<unknown>) {
  const { url } = yield* startEmulator(rules);
  const { begun, tools, finish } = yield* jobs;

  yield* work(step).pipe(
    Effect.provide(emulatedModel(url)),
    Effect.provideService(ToolRegistry, tools),
    Effect.forkScoped,
  );

  return {
    url,
    begun,
    finish,
    asked: (count: number) =>
      soon(Effect.filterOrFail(requests(url), (all) => all.length === count)),
    begins: (job: string) =>
      soon(Effect.suspend(() => (begun.includes(job) ? Effect.void : Effect.fail("Not yet")))),
    finished: soon(Effect.filterOrFail(said, (all) => all.at(-1) === "done")),
  };
});

const once = (id: string, reply: ReadonlyArray<unknown>, ttftMs = 0) => ({
  id,
  times: 1,
  timing: { ttftMs },
  reply,
});

it.live("starts thinking again with both messages when they write again meanwhile", () =>
  Effect.gen(function* () {
    const { url, asked, finished } = yield* working([
      once("cut off", [says("Milk and eggs, then.")], 30_000),
      once("both", [says("Just milk.")]),
    ]);

    yield* write("Get milk and eggs.");
    yield* asked(1);
    yield* write("No eggs.");

    expect(yield* finished).toEqual([
      "wrote Get milk and eggs.",
      "wrote No eggs.",
      "says Just milk.",
      "done",
    ]);
    const [first, second] = yield* requests(url);
    expect(first).not.toContain(whileWorkingNote);
    expect(second).toContain("Get milk and eggs.");
    expect(second?.split(whileWorkingNote)).toHaveLength(2);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("answers them while a step runs on, and passes on its result once it's there", () =>
  Effect.gen(function* () {
    const { url, begins, asked, finish, finished } = yield* working([
      once("look", [says("I'll watch it."), look("slow")]),
      once("aside", [says("At 10:30.")]),
      once("result", [says("Here's the recipe.")]),
    ]);

    yield* write("Watch this.");
    yield* begins("slow");
    yield* write("When's my dentist?");
    yield* asked(2);
    yield* soon(Effect.filterOrFail(said, (all) => all.includes("says At 10:30.")));
    yield* finish("slow");

    expect(yield* finished).toEqual([
      "wrote Watch this.",
      'says I\'ll watch it., calls {"job":"slow"}',
      'started {"job":"slow"}',
      "wrote When's my dentist?",
      "says At 10:30.",
      "finished slow is done.",
      "says Here's the recipe.",
      "done",
    ]);
    const all = yield* requests(url);
    expect(all).toHaveLength(3);
    expect(all[1]).toContain("Still running. Its result comes later");
    expect(all[2]).toMatch(/<result call=.*tool=.*look.*slow is done\./u);
    expect(yield* rewrites(url)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("lets quick steps finish before it reads what they wrote", () =>
  Effect.gen(function* () {
    const { url, begins, asked, finish, finished } = yield* working([
      once("look", [look("slow")]),
      once("both", [says("Both done.")]),
    ]);

    yield* write("Look it up.");
    yield* begins("slow");
    yield* write("And hurry.");
    yield* Effect.sleep("300 millis");
    yield* finish("slow");
    yield* asked(2);
    yield* finished;

    const [, second] = yield* requests(url);
    expect(second).not.toContain("Still running.");
    expect(second).toContain("slow is done.");
    expect(second).toContain("And hurry.");
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("holds back changes it hasn't started when they write again", () =>
  Effect.gen(function* () {
    const { begun, begins, asked, finish, finished } = yield* working([
      once("changes", [change("slow"), change("eggs")]),
      once("again", [says("I'll leave out the eggs.")]),
      once("result", [says("Milk is on the list.")]),
    ]);

    yield* write("Add milk and eggs.");
    yield* begins("slow");
    yield* write("No eggs.");
    yield* asked(2);
    yield* finish("slow");

    expect(yield* finished).toEqual([
      "wrote Add milk and eggs.",
      'calls {"job":"slow"}, calls {"job":"eggs"}',
      'started {"job":"slow"}',
      `finished ${notRun.wroteAgain}`,
      "wrote No eggs.",
      expect.stringMatching(/^(says I'll leave|finished slow)/u),
      expect.stringMatching(/^(says I'll leave|finished slow)/u),
      "says Milk is on the list.",
      "done",
    ]);
    expect(begun).toEqual(["slow"]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("makes changes one after another, also across replies", () =>
  Effect.gen(function* () {
    const { begun, begins, asked, finish, finished } = yield* working([
      once("first", [change("slow")]),
      once("second", [change("next")]),
      once("done", [says("All changed.")]),
      once("spare", [says("All changed.")]),
    ]);

    yield* write("Change one.");
    yield* begins("slow");
    yield* write("Then the next.");
    yield* asked(2);
    yield* Effect.sleep("500 millis");
    expect(begun).toEqual(["slow"]);
    yield* finish("slow");
    yield* finished;
    expect(begun).toEqual(["slow", "next"]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("keeps someone else's message until its steps are done", () =>
  Effect.gen(function* () {
    const { url, begins, asked, finish, finished } = yield* working([
      once("look", [look("slow")]),
      once("after", [says("Here you both go.")]),
    ]);
    const guest = yield* personFor("telegram", "8", "Bo");

    yield* write("Look at my calendar.");
    yield* begins("slow");
    yield* write("What's in it?", guest);
    yield* Effect.sleep("2500 millis");
    expect(yield* requests(url)).toHaveLength(1);
    yield* finish("slow");
    yield* asked(2);

    expect((yield* finished).slice(2)).toEqual([
      'started {"job":"slow"}',
      "finished slow is done.",
      "wrote What's in it?",
      "says Here you both go.",
      "done",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("doesn't count a result that came while it was thinking as seen", () =>
  Effect.gen(function* () {
    const { url, begins, asked, finish, finished } = yield* working([
      once("look", [look("slow")]),
      once("aside", [says("Hello.")], 1500),
      once("result", [says("Found it.")]),
    ]);

    yield* write("Look.");
    yield* begins("slow");
    yield* write("Hi?");
    yield* asked(2);
    yield* finish("slow");

    expect((yield* finished).slice(3)).toEqual([
      "wrote Hi?",
      "finished slow is done.",
      "says Hello.",
      "says Found it.",
      "done",
    ]);
    expect((yield* readUnsummarised(main)).map(({ type }) => type).slice(-4)).toEqual([
      "model-responded",
      "tool-finished",
      "model-responded",
      "turn-finished",
    ]);
    expect(yield* rewrites(url)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("downloads a file once, also when it answers before the file is there", () =>
  Effect.gen(function* () {
    const there = yield* Deferred.make<void>();
    let fetched = 0;
    const slowFile = {
      source: "elsewhere",
      name: "Elsewhere",
      fetch: () => {
        fetched += 1;
        return Stream.fromEffect(
          Effect.as(Deferred.await(there), new TextEncoder().encode("The plan.")),
        );
      },
    };

    yield* Effect.gen(function* () {
      const { asked, finished } = yield* working([
        once("first", [says("Hello.")], 500),
        once("file", [says("I've read it.")]),
      ]);

      yield* write("Hi.");
      yield* asked(1);
      yield* addInput({
        threadId: main,
        data: {
          authorId: owner,
          content: [
            {
              type: "file",
              mediaType: "text/plain",
              name: "plan.txt",
              awaited: true,
              origin: { source: "elsewhere", ref: {} },
            },
          ],
        },
      });
      yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
      yield* soon(Effect.filterOrFail(said, (all) => all.includes("says Hello.")));
      yield* Effect.sleep("200 millis");
      yield* Deferred.succeed(there, undefined);

      expect(yield* finished).toEqual([
        "wrote Hi.",
        "says Hello.",
        "wrote ",
        "says I've read it.",
        "done",
      ]);
      expect(fetched).toBe(1);
    }).pipe(Effect.provideService(FileSources, new Map([["elsewhere", slowFile]])));
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("ends every step that still runs when they stop it", () =>
  Effect.gen(function* () {
    const { begins, asked } = yield* working([
      once("look", [look("slow"), look("slower")]),
      once("aside", [says("One moment.")]),
    ]);

    yield* write("Look.");
    yield* begins("slower");
    yield* write("Well?");
    yield* asked(2);
    yield* soon(Effect.filterOrFail(said, (all) => all.includes("says One moment.")));
    expect(yield* stopThread(main)).toBe(true);

    const all = yield* soon(Effect.filterOrFail(said, (all) => all.at(-1) === "stopped"));
    expect(all.filter((each) => each === `finished ${stoppedResult}`)).toHaveLength(2);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("says a step was cut off when Lumkin restarts while it runs on", () =>
  Effect.gen(function* () {
    yield* write("Watch this.");
    const claim = Option.getOrThrow(yield* claimThread());
    const responded = (content: ReadonlyArray<any>, stopReason: "toolUse" | "stop") =>
      appendEvent(claim, {
        type: "model-responded",
        data: {
          api: "openai-responses",
          provider: "openai",
          model: "gpt-x",
          content,
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
          stopReason,
        },
      });

    yield* takeInputs(claim);
    yield* responded(
      [{ type: "toolCall", id: "call_1", name: "look", arguments: { job: "slow" } }],
      "toolUse",
    );
    yield* appendEvent(claim, {
      type: "tool-started",
      data: { toolCallId: "call_1", name: "look", arguments: { job: "slow" } },
    });
    yield* write("Well?");
    yield* takeInputs(claim);
    yield* responded([{ type: "text", text: "One moment." }], "stop");
    yield* releaseClaim(claim);

    const { url, begun, finished } = yield* working([once("after", [says("I'll look again.")])]);

    yield* finished;
    expect(begun).toEqual([]);
    const [request] = yield* requests(url);
    expect(request).toContain(JSON.stringify(stillRunning("call_1")).slice(1, 40));
    expect(request).toMatch(/<result call=.*call_1.*outcome is unknown/u);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);
