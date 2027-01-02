import { createServer } from "node:http";
import { text } from "node:stream/consumers";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { twoPeople, using } from "../home.ts";

const signature = { google: { thought_signature: "sig-1" } };

const chunk = (delta: object, finish: string | null) =>
  `data: ${JSON.stringify({
    id: "chat",
    object: "chat.completion.chunk",
    created: 1,
    model: "gemini-helium",
    choices: [{ index: 0, delta, finish_reason: finish }],
    ...(finish === null
      ? {}
      : { usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }),
  })}\n\n`;

const refusal = [
  {
    error: { code: 400, message: "Please pass a valid API key", status: "INVALID_ARGUMENT" },
  },
];

interface Asked {
  readonly model: string;
  readonly reasoning_effort?: string;
  readonly messages: ReadonlyArray<{ readonly role: string; readonly tool_calls?: unknown }>;
}

const google = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{
        readonly url: string;
        readonly asked: ReadonlyArray<Asked>;
        readonly close: () => void;
      }>((resolve) => {
        const asked: Array<Asked> = [];
        const server = createServer(async (request, response) => {
          const body = await text(request);
          const path = request.url?.split("?")[0];
          const key = request.headers["x-goog-api-key"] ?? request.headers.authorization;

          if (key !== "good" && key !== "Bearer good") {
            response.writeHead(400, { "content-type": "application/json" });
            return response.end(JSON.stringify(refusal));
          }
          if (path === "/models") {
            response.writeHead(200, { "content-type": "application/json" });
            return response.end(
              JSON.stringify({
                models: [
                  {
                    name: "models/gemini-helium",
                    displayName: "Gemini Helium",
                    supportedGenerationMethods: ["generateContent"],
                    thinking: true,
                  },
                  {
                    name: "models/gemini-nano-banana-3",
                    displayName: "Nano Banana 3",
                    supportedGenerationMethods: ["generateContent"],
                  },
                ],
              }),
            );
          }
          const received: Asked = JSON.parse(body);
          const wantsTime = JSON.stringify(received.messages.at(-1)).includes("What time is it?");

          asked.push(received);
          response.writeHead(200, { "content-type": "text/event-stream" });
          response.end(
            (wantsTime
              ? chunk(
                  {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-time",
                        type: "function",
                        function: { name: "current_time", arguments: "{}" },
                        extra_content: signature,
                      },
                    ],
                  },
                  null,
                ) + chunk({}, "tool_calls")
              : chunk({ role: "assistant", content: "It's noon." }, null) + chunk({}, "stop")) +
              "data: [DONE]\n\n",
          );
        });

        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;

          resolve({ url: `http://127.0.0.1:${port}`, asked, close: () => server.close() });
        });
      }),
  ),
  ({ close }) => Effect.sync(close),
);

it.live("thinks with Google's model, and gives back what it signed its calls with", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { url, asked } = yield* google;
      const page = yield* using(home, ana);
      const connect = (key: string, at = url) =>
        Effect.map(
          page.ask("/connections/model-key", { provider: "google_api", key, url: at }),
          ({ status }) => status,
        );

      expect(yield* connect("bad")).toBe(400);
      expect(yield* connect("good", "http://127.0.0.1:1")).toBe(503);
      expect(JSON.parse((yield* page.ask("/models")).text)).toMatchObject({ connected: [] });

      expect(yield* connect("good")).toBe(204);
      expect(JSON.parse((yield* page.ask("/models/available")).text)).toEqual([
        {
          provider: "google_api",
          models: [
            {
              name: "gemini-helium",
              label: "Gemini Helium",
              usualEffort: null,
              efforts: ["low", "medium", "high", "xhigh"],
            },
          ],
          images: [
            {
              name: "gemini-nano-banana-3",
              label: "Nano Banana 3",
              usualEffort: null,
              efforts: null,
            },
          ],
        },
      ]);
      yield* page.ask("/models", {
        provider: "google_api",
        name: "gemini-helium",
        effort: "low",
      });

      yield* page.send("What time is it?");
      yield* page.settled(1);

      const replied = asked.find(({ messages }) => messages.at(-1)?.role === "tool");
      expect(replied).toMatchObject({ model: "gemini-helium", reasoning_effort: "low" });
      expect(replied?.messages.at(-2)).toMatchObject({
        role: "assistant",
        tool_calls: [{ id: "call-time", extra_content: signature }],
      });
      expect(JSON.stringify((yield* page.events).events)).toContain("It's noon.");
    }),
  ),
);
