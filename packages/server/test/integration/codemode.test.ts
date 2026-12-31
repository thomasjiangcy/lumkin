import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type CallToolResult,
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";

import { McpServers } from "#mcp/servers.ts";
import { codemode, scriptTools } from "#tools/codemode.ts";
import { render } from "#prompt/sections.ts";
import { startMcpServer } from "./mcp-server.ts";
import { soon } from "./waiting.ts";
import { LocalGoogle, main, ForScripts, NewDatabase, Servers } from "./new-database.ts";

const inChat = { readOnly: false, changes: "asked-for" } as const;

const context = { threadId: main, callId: "call_0" };

const listed = [
  {
    name: "add",
    description: "Adds two numbers.\nBoth must be integers.",
    inputSchema: {
      type: "object" as const,
      properties: { a: { type: "number" }, b: { type: "number" } },
      required: ["a", "b"],
    },
  },
  { name: "refuse", description: "Always fails.", inputSchema: { type: "object" as const } },
  { name: "picture", description: "Returns a picture.", inputSchema: { type: "object" as const } },
  {
    name: "weather-now",
    description: "Says the weather.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object" as const, properties: { city: { type: "string" } } },
    outputSchema: {
      type: "object" as const,
      properties: { city: { type: "string" }, degrees: { type: "number" } },
      required: ["city", "degrees"],
    },
  },
];

const answers: Record<string, (args: Record<string, unknown>) => CallToolResult> = {
  add: ({ a, b }) => ({ content: [{ type: "text", text: `${Number(a) + Number(b)}` }] }),
  refuse: () => ({ content: [{ type: "text", text: "Not allowed." }], isError: true }),
  "weather-now": ({ city }) => ({
    content: [{ type: "text", text: `{"city":"${String(city)}","degrees":21}` }],
    structuredContent: { city, degrees: 21 },
  }),
  picture: () => ({
    content: [
      { type: "text", text: "Here it is." },
      { type: "image", data: "AAAA", mimeType: "image/png" },
    ],
  }),
};

const tools = () => {
  const server = new McpServer({ name: "test", version: "1.0.0" }, { capabilities: { tools: {} } });

  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: listed }));
  server.server.setRequestHandler(
    CallToolRequestSchema,
    ({ params }) =>
      answers[params.name]?.(params.arguments ?? {}) ?? {
        content: [{ type: "text", text: `No tool named ${params.name}.` }],
        isError: true,
      },
  );

  return server;
};

const run = (code: string, readOnly = false) =>
  codemode({ readOnly, changes: readOnly ? "none" : "asked-for" })
    .run({ code }, context)
    .pipe(
      Effect.map((content) =>
        content.map((part) => (part.type === "text" ? part.text : "")).join(""),
      ),
    );

const failure = (code: string) =>
  Effect.map(Effect.flip(codemode(inChat).run({ code }, context)), (error) =>
    error._tag === "ToolFailed" ? error.message : error._tag,
  );

const Connected = Layer.merge(Servers, ForScripts).pipe(
  Layer.provide(LocalGoogle),
  Layer.provideMerge(NewDatabase),
);

const connected = Effect.gen(function* () {
  const { url } = yield* startMcpServer(tools);
  yield* (yield* McpServers).add({ name: "test", url });

  return url;
});

it.live("runs a TypeScript script and gives back what it logged and returned", () =>
  Effect.gen(function* () {
    expect(yield* scriptTools(inChat)).toEqual([]);
    expect(
      yield* run('const n: number = 2;\nconsole.log("adding", n);\nreturn { sum: n + n };'),
    ).toBe('adding 2\n[Returned]\n{\n  "sum": 4\n}');
    expect(yield* run("const x = 1;")).toBe("[The script logged and returned nothing.]");
  }).pipe(Effect.provide(Connected)),
);

it.live("has only what's said to be read only when that's all it may use", () =>
  Effect.gen(function* () {
    yield* connected;

    const [section] = yield* scriptTools({ readOnly: true, changes: "none" });
    expect(section === undefined ? "" : render([section])).toMatch(
      /signature\.\ntest\.weather_now: Says the weather\.$/,
    );
    expect(yield* run('return (await test.weather_now({ city: "Oslo" })).degrees;', true)).toBe(
      "[Returned]\n21",
    );
    const refused = yield* Effect.flip(
      codemode({ readOnly: true, changes: "none" }).run(
        { code: "return await test.add({ a: 1, b: 2 });" },
        context,
      ),
    );
    expect(refused).toMatchObject({ _tag: "ToolFailed" });
    expect(yield* run('return await docs("email");', true)).not.toMatch(
      /create_draft|update_draft|email\.update/,
    );
    expect(yield* run('return await docs("email");', true)).toContain("email.search");
  }).pipe(Effect.scoped, Effect.provide(Connected)),
);

it.live("names each connected service and what its functions do", () =>
  Effect.gen(function* () {
    yield* connected;

    expect(render(yield* scriptTools(inChat))).toBe(
      [
        "# Tools for scripts",
        'Call these in a script with the codemode tool. Where only a summary is given, docs("<tool>") in a script returns the full signature.',
        "test.add: Adds two numbers.",
        "test.refuse: Always fails.",
        "test.picture: Returns a picture.",
        "test.weather_now: Says the weather.",
      ].join("\n"),
    );
  }).pipe(Effect.scoped, Effect.provide(Connected)),
);

it.live("calls a service's functions, several at once", () =>
  Effect.gen(function* () {
    yield* connected;

    expect(
      yield* run(
        'const [a, b] = await Promise.all([test.add({ a: 2, b: 3 }), test.weather_now({ city: "Oslo" })]);\nreturn `${a} ${b.city} ${b.degrees}`;',
      ),
    ).toBe("[Returned]\n5 Oslo 21");
    expect(yield* run("return await test.picture({})")).toBe(
      "[Returned]\nHere it is.\n[image left out]",
    );
  }).pipe(Effect.scoped, Effect.provide(Connected)),
);

it.live("describes a service's functions in TypeScript", () =>
  Effect.gen(function* () {
    yield* connected;

    expect(yield* run('return await docs("test.add")')).toBe(
      [
        "[Returned]",
        "// Adds two numbers.",
        "// Both must be integers.",
        "test.add(args: { a: number; b: number; }): Promise<string>;",
      ].join("\n"),
    );
    expect(yield* run('return await docs("test")')).toContain(
      "weather_now(args: { city?: string; }): Promise<{ city: string; degrees: number; }>;",
    );
    expect(yield* failure('await docs("other")')).toBe(
      "[The script failed: Error: Nothing is named other. You have: email, documents, test.]",
    );
  }).pipe(Effect.scoped, Effect.provide(Connected)),
);

it.live("lets the script hear when a call fails, and fails with what it didn't catch", () =>
  Effect.gen(function* () {
    yield* connected;

    expect(
      yield* run(
        'try { await test.refuse({}) } catch (error) { return "heard: " + error.message }',
      ),
    ).toBe("[Returned]\nheard: Not allowed.");
    expect(yield* failure('console.log("before");\nawait test.refuse({});')).toBe(
      "before\n[The script failed: Error: Not allowed.]",
    );
    expect(yield* failure("await test.ad({ a: 1, b: 2 })")).toBe(
      "[The script failed: TypeError: test has no ad. It has add, refuse, picture, weather_now.]",
    );
    expect(yield* failure("return (")).toContain("[The script failed: SyntaxError:");
  }).pipe(Effect.scoped, Effect.provide(Connected)),
);

it.live("stops a script that never ends, without holding up the server", () =>
  Effect.gen(function* () {
    const ticking = Effect.sleep("5 millis").pipe(
      Effect.repeat({ times: 20 }),
      Effect.as("ticked"),
    );

    expect(yield* Effect.raceFirst(run("while (true) {}"), ticking)).toBe("ticked");
  }).pipe(Effect.provide(Connected)),
);

it.live("says when a service can't be reached", () =>
  Effect.gen(function* () {
    yield* Effect.scoped(connected);

    expect(render(yield* scriptTools(inChat))).toContain("test: couldn't list its tools: test: ");
  }).pipe(Effect.provide(Connected)),
);

it.live("waits once for a service that doesn't answer, and has its functions once it does", () =>
  Effect.gen(function* () {
    const asked = Promise.withResolvers<void>();
    const answering = Promise.withResolvers<void>();
    const { url } = yield* startMcpServer(() => {
      const server = tools();

      server.server.setRequestHandler(ListToolsRequestSchema, async () => {
        asked.resolve();
        await answering.promise;

        return { tools: listed };
      });

      return server;
    });
    yield* (yield* McpServers).add({ name: "test", url });

    const inScripts = Effect.map(scriptTools(inChat), render);
    const waiting = yield* Effect.forkChild(inScripts);

    yield* Effect.promise(() => asked.promise);
    yield* TestClock.adjust("10 seconds");
    expect(yield* Fiber.join(waiting)).toContain("It didn't answer in time.");
    expect(yield* inScripts).toContain("It didn't answer in time.");

    answering.resolve();
    yield* soon(Effect.filterOrFail(inScripts, (functions) => functions.includes("test.add"))).pipe(
      TestClock.withLive,
    );
  }).pipe(Effect.provide([Connected, TestClock.layer()]), Effect.scoped),
);
