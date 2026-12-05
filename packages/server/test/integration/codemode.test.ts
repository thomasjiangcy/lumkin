import { createServer } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  type CallToolResult,
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";

import { layer as Mcp, McpServers } from "#mcp/servers.ts";
import { codemode, servicesIndex } from "#tools/codemode.ts";
import { NewDatabase } from "./new-database.ts";

const context = { threadId: 1, callId: "call_0" };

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

/** A remote MCP server with no auth, as the SDK serves one, keeping no sessions. */
const startServer = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{ readonly url: string; readonly close: () => void }>((started) => {
        const http = createServer((request, response) => {
          const server = tools();
          const transport = new StreamableHTTPServerTransport({});

          response.on("close", () => {
            void transport.close();
            void server.close();
          });
          void server.connect(transport).then(() => transport.handleRequest(request, response));
        });

        http.listen(0, "127.0.0.1", () => {
          const address = http.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;

          started({
            url: `http://127.0.0.1:${port}/mcp`,
            close: () => http.close(),
          });
        });
      }),
  ),
  ({ close }) => Effect.sync(close),
);

const run = (code: string) =>
  codemode
    .run({ code }, context)
    .pipe(
      Effect.map((content) =>
        content.map((part) => (part.type === "text" ? part.text : "")).join(""),
      ),
    );

const failure = (code: string) =>
  Effect.map(Effect.flip(codemode.run({ code }, context)), (error) =>
    error._tag === "ToolFailed" ? error.message : error._tag,
  );

const Servers = Mcp.pipe(Layer.provideMerge(NewDatabase));

const connected = Effect.gen(function* () {
  const { url } = yield* startServer;
  yield* (yield* McpServers).add({ name: "test", url });

  return url;
});

it.live("runs a TypeScript script and gives back what it logged and returned", () =>
  Effect.gen(function* () {
    expect(yield* servicesIndex).toBe("");
    expect(
      yield* run('const n: number = 2;\nconsole.log("adding", n);\nreturn { sum: n + n };'),
    ).toBe('adding 2\n[Returned]\n{\n  "sum": 4\n}');
    expect(yield* run("const x = 1;")).toBe("[The script logged and returned nothing.]");
  }).pipe(Effect.provide(Servers)),
);

it.live("names each connected service and what its functions do", () =>
  Effect.gen(function* () {
    yield* connected;

    expect(yield* servicesIndex).toBe(
      [
        "# Connected services",
        'Use them in a script with the codemode tool. docs("<service>") returns a service\'s full signatures.',
        "## test\n- add: Adds two numbers.\n- refuse: Always fails.\n- picture: Returns a picture.\n- weather_now: Says the weather.",
      ].join("\n\n"),
    );
  }).pipe(Effect.scoped, Effect.provide(Servers)),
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
  }).pipe(Effect.scoped, Effect.provide(Servers)),
);

it.live("describes a service's functions in TypeScript", () =>
  Effect.gen(function* () {
    yield* connected;

    expect(yield* run('return await docs("test.add")')).toBe(
      [
        "[Returned]",
        "declare const test: {",
        "  /**",
        "   * Adds two numbers.",
        "   * Both must be integers.",
        "   */",
        "  add(args: { a: number; b: number; }): Promise<string>;",
        "};",
      ].join("\n"),
    );
    expect(yield* run('return await docs("test")')).toContain(
      "weather_now(args: { city?: string; }): Promise<{ city: string; degrees: number; }>;",
    );
    expect(yield* failure('await docs("other")')).toBe(
      "[The script failed: Error: No service named other. Connected: test.]",
    );
  }).pipe(Effect.scoped, Effect.provide(Servers)),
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
  }).pipe(Effect.scoped, Effect.provide(Servers)),
);

it.live("stops a script that never ends, without holding up the server", () =>
  Effect.gen(function* () {
    let ticks = 0;
    const ticking = yield* Effect.forkChild(
      Effect.forever(
        Effect.andThen(
          Effect.sleep("5 millis"),
          Effect.sync(() => ticks++),
        ),
      ),
    );
    const stopped = yield* Effect.flip(run("while (true) {}").pipe(Effect.timeout("300 millis")));
    yield* Fiber.interrupt(ticking);

    expect(stopped._tag).toBe("TimeoutError");
    expect(ticks).toBeGreaterThan(20);
  }).pipe(Effect.provide(Servers)),
);

it.live("says when a service can't be reached", () =>
  Effect.gen(function* () {
    yield* Effect.scoped(connected);

    expect(yield* servicesIndex).toContain("## test\n[Couldn't list what it does: test: ");
  }).pipe(Effect.provide(Servers)),
);
