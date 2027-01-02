import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { startEmulator } from "./emulator.ts";
import { inDatabase, twoPeople, using } from "./home.ts";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const foxPath = `attachments/${createHash("sha256").update(png).digest("hex").slice(0, 8)}/red-fox.png`;

interface Asked {
  readonly model: string;
  readonly store: boolean;
  readonly input: ReadonlyArray<{ readonly type: string; readonly data?: string }>;
  readonly response_format: object;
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

          response.writeHead(200, { "content-type": "application/json" });

          if (request.url?.startsWith("/models") === true) {
            return response.end(
              JSON.stringify({
                models: [
                  { name: "models/gemini-nano-banana-3" },
                  { name: "models/gemini-3-pro-image" },
                ],
              }),
            );
          }
          const received: Asked = JSON.parse(body);

          asked.push(received);
          response.end(
            JSON.stringify({
              status: "completed",
              steps: [
                { type: "user_input", content: [] },
                {
                  type: "model_output",
                  content: body.includes("refuse")
                    ? [{ type: "text", text: "I can't make that." }]
                    : [
                        {
                          type: "image",
                          mime_type: "image/png",
                          data: png.toString("base64"),
                        },
                      ],
                },
              ],
            }),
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

const asksFor = (words: string, args: object) => ({
  id: words,
  match: { textContains: words, hasToolResult: false },
  reply: [{ type: "tool_call" as const, name: "images__generate", arguments: args }],
});

it.live("asks for a provider, then generates an image, sends it, and changes it", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { url, asked } = yield* google;
      const model = yield* startEmulator([
        asksFor("Draw a fox.", { prompt: "A red fox.", name: "red-fox", send: true }),
        asksFor("Make it blue.", {
          prompt: "Make the fox blue.",
          name: "blue-fox",
          from: [foxPath],
          aspect_ratio: "16:9",
          size: "2K",
        }),
        asksFor("Please refuse.", { prompt: "Please refuse.", name: "no" }),
        {
          id: "disconnect",
          match: { textContains: "Disconnect Google.", hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__disconnect",
              arguments: { service: "model", account: "google_api" },
            },
          ],
        },
        { id: "otherwise", reply: [{ type: "text", text: "Done." }] },
      ]);
      const page = yield* using(home, ana);
      const finished = inDatabase(ana, (database) =>
        database
          .prepare("select data from events where type = 'tool-finished' order by rowid desc")
          .all()
          .map(({ data }) => JSON.parse(String(data))),
      );

      yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
      yield* page.send("Draw a fox.");
      yield* page.settled(1);
      expect((yield* page.events).asks).toMatchObject([{ kind: "images" }]);

      yield* page.ask("/connections/model-key", { provider: "google_api", key: "good", url });
      expect((yield* page.settled(2)).asks).toEqual([]);
      expect(JSON.parse((yield* page.ask("/models")).text).main.provider).toBe("openai_api");
      expect(yield* page.lastAnswer).toContain("generates images from now on");

      yield* page.send("Draw a fox.");
      yield* page.settled(3);
      expect(asked).toEqual([
        {
          model: "gemini-nano-banana-3",
          store: false,
          input: [{ type: "text", text: "A red fox." }],
          response_format: { type: "image", mime_type: "image/png", image_size: "1K" },
        },
      ]);
      const [made] = yield* finished;
      expect(made.sent).toMatchObject([{ name: "red-fox.png", mediaType: "image/png" }]);
      expect(made.content[0].text).toContain(`It's at ${foxPath}.`);

      yield* page.send("Make it blue.");
      yield* page.settled(4);
      expect(asked.at(-1)).toMatchObject({
        input: [
          { type: "text", text: "Make the fox blue." },
          { type: "image", mime_type: "image/png", data: png.toString("base64") },
        ],
        response_format: { image_size: "2K", aspect_ratio: "16:9" },
      });
      expect((yield* finished)[0].sent).toBeUndefined();

      yield* page.send("Please refuse.");
      yield* page.settled(5);
      expect((yield* finished)[0]).toMatchObject({
        isError: true,
        content: [
          {
            text: "There's no image. Google said: I can't make that. (gemini-nano-banana-3)",
          },
        ],
      });

      const { provider, name, effort } = JSON.parse((yield* page.ask("/models")).text).main;
      const choice = { provider, name, effort };
      const listed = JSON.parse((yield* page.ask("/models/available")).text);
      const images = { provider: "google_api", name: "gemini-3-pro-image" };

      expect(listed.find((each: any) => each.provider === "google_api").images).toMatchObject([
        { name: "gemini-nano-banana-3" },
        { name: "gemini-3-pro-image" },
      ]);
      expect((yield* page.ask("/models", { ...choice, images })).status).toBe(204);
      expect(JSON.parse((yield* page.ask("/models")).text).images).toMatchObject(images);

      yield* page.send("Disconnect Google.");
      yield* page.settled(6);
      const [ask] = (yield* page.events).asks;
      expect(ask).toMatchObject({
        from: { provider: "google_api", inUse: false, imagesFrom: null },
      });
    }),
  ),
);
