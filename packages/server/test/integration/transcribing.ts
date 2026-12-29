import { createServer } from "node:http";
import { text } from "node:stream/consumers";

import { expect } from "@effect/vitest";
import { Effect } from "effect";

import { startEmulator } from "./emulator.ts";
import { countedIn } from "./counted-recording.ts";
import { type Home, inDatabase, type Person, using } from "./home.ts";

export const account = {
  accountId: "0123456789abcdef0123456789abcdef",
  token: "cf-token-for-tests",
};

const model = "@cf/openai/whisper-large-v3-turbo";

const failing = (code: number) => ({ success: false, errors: [{ code, message: "No." }] });

const answerTo = (said: string, again: boolean): [number, unknown] => {
  switch (said) {
    case "music":
      return [200, { success: true, result: { text: " " } }];
    case "too much":
      return [429, failing(3036)];
    case "noise":
      return [400, failing(5004)];
    case "busy at first":
      return again
        ? [200, { success: true, result: { text: "Second try." } }]
        : [429, failing(3040)];
    default:
      return [200, { success: true, result: { text: ` ${said}` } }];
  }
};

export const startCloudflare = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{
        url: string;
        down: boolean;
        refusing: [number, number] | null;
        runs: Array<string>;
        largest: number;
        abandoned: number;
        close: () => void;
      }>((resolve) => {
        const server = createServer(async (request, response) => {
          if (request.url === `/accounts/${account.accountId}/ai/run/${model}`) {
            const { audio, vad_filter } = JSON.parse(await text(request));
            const sent = Buffer.from(audio, "base64");
            cloudflare.largest = Math.max(cloudflare.largest, sent.length);
            const heard = await countedIn(sent);
            const said = heard?.text ?? sent.toString();
            const [status, body] =
              cloudflare.refusing !== null
                ? [cloudflare.refusing[0], failing(cloudflare.refusing[1])]
                : heard === null
                  ? answerTo(said, cloudflare.runs.includes(said))
                  : [200, { success: true, result: heard }];

            cloudflare.runs.push(said);
            if (said === "never heard") {
              response.on("close", () => (cloudflare.abandoned += 1));
              return;
            }
            expect(vad_filter).toBe(true);
            expect(request.headers.authorization).toBe(`Bearer ${account.token}`);
            response.writeHead(status);
            response.end(JSON.stringify(body));
            return;
          }
          const known =
            request.url?.startsWith(`/accounts/${account.accountId}/ai/models/search?`) === true &&
            request.headers.authorization === `Bearer ${account.token}`;

          response.writeHead(cloudflare.down ? 503 : known ? 200 : 401);
          response.end(JSON.stringify({ success: known, errors: [], messages: [], result: [] }));
        });
        const cloudflare = {
          url: "",
          down: false,
          refusing: null,
          runs: new Array<string>(),
          largest: 0,
          abandoned: 0,
          close: () => server.close(),
        };

        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;

          cloudflare.url = `http://127.0.0.1:${port}`;
          resolve(cloudflare);
        });
      }),
  ),
  ({ close }) => Effect.sync(close),
);

const calling = (id: string, words: string, name: string, args: Record<string, string>) => ({
  id,
  match: { textContains: words, hasToolResult: false },
  reply: [{ type: "tool_call", name, arguments: args }],
});

const rules = [
  { id: "answered", match: { textContains: "<answer" }, reply: [{ type: "text", text: "Ok." }] },
  calling("connect", "Listen to audio", "settings__connect", {
    service: "transcription",
    message: "Connect it?",
  }),
  calling("disconnect", "Stop listening", "settings__disconnect", { service: "transcription" }),
  { id: "done", reply: [{ type: "text", text: "Done." }] },
];

export const lastResult = (person: Person) =>
  inDatabase(person, (database) =>
    String(
      database.prepare("select result from tool_call order by rowid desc limit 1").get()?.[
        "result"
      ],
    ),
  );

export const open = Effect.fnUntraced(function* (home: Home, person: Person) {
  const model = yield* startEmulator(rules);
  const page = yield* using(home, person);
  let turns = 0;

  yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });

  const settled = Effect.suspend(() => {
    turns += 1;
    return page.settled(turns);
  });

  return {
    ...page,
    model: model.url,
    answered: settled,
    says: Effect.fnUntraced(function* (text: string) {
      yield* page.send(text);
      yield* settled;

      const { asks } = yield* page.events;
      return { asks, said: yield* lastResult(person) };
    }),
  };
});
