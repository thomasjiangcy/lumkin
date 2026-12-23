import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";

import { expect, it } from "@effect/vitest";
import { Clock, Effect } from "effect";

import { lumkinWith } from "#cli/serve.ts";
import { Cloudflare } from "#connections/cloudflare.ts";
import { sharedSetting } from "#control/settings.ts";
import { setRules, startEmulator } from "./emulator.ts";
import { counted, countedIn, filmOf } from "./counted-recording.ts";
import {
  type Home,
  inControl,
  inDatabase,
  type Person,
  savedBy,
  twoPeople,
  using,
} from "./home.ts";

const account = { accountId: "0123456789abcdef0123456789abcdef", token: "cf-token-for-tests" };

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

const startCloudflare = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{
        url: string;
        down: boolean;
        refusing: [number, number] | null;
        runs: Array<string>;
        close: () => void;
      }>((resolve) => {
        const server = createServer(async (request, response) => {
          if (request.url === `/accounts/${account.accountId}/ai/run/${model}`) {
            const { audio, vad_filter } = JSON.parse(await text(request));
            const sent = Buffer.from(audio, "base64");
            const heard = await countedIn(sent);
            const said = heard?.text ?? sent.toString();
            const [status, body] =
              cloudflare.refusing !== null
                ? [cloudflare.refusing[0], failing(cloudflare.refusing[1])]
                : heard === null
                  ? answerTo(said, cloudflare.runs.includes(said))
                  : [200, { success: true, result: heard }];

            cloudflare.runs.push(said);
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

const calling = (id: string, words: string, name: string, service: string) => ({
  id,
  match: { textContains: words, hasToolResult: false },
  reply: [{ type: "tool_call", name, arguments: { service } }],
});

const rules = [
  { id: "answered", match: { textContains: "<answer" }, reply: [{ type: "text", text: "Ok." }] },
  calling("connect", "Listen to audio", "connect", "transcription"),
  calling("disconnect", "Stop listening", "disconnect", "cloudflare"),
  { id: "done", reply: [{ type: "text", text: "Done." }] },
];

const lastResult = (person: Person) =>
  inDatabase(person, (database) =>
    String(
      database.prepare("select result from tool_call order by rowid desc limit 1").get()?.[
        "result"
      ],
    ),
  );

const open = Effect.fnUntraced(function* (home: Home, person: Person) {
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

it.live("lets only the operator connect what turns audio into text, once for everyone", () =>
  Effect.gen(function* () {
    const cloudflare = yield* startCloudflare;

    yield* twoPeople(
      ([ana, ben], home) =>
        Effect.gen(function* () {
          const hers = yield* open(home, ana);
          const his = yield* open(home, ben);
          const connect = "/connections/cloudflare";
          const provider = inControl(home, sharedSetting("transcription.provider"));

          expect((yield* his.ask(connect, account)).status).toBe(403);
          const refused = yield* his.says("Listen to audio");
          expect(refused.asks).toEqual([]);
          expect(refused.said).toContain("Only the person who runs this Lumkin can set up");

          expect((yield* hers.says("Listen to audio")).asks).toMatchObject([
            { kind: "transcription" },
          ]);
          expect((yield* hers.ask(connect, { ...account, token: "wrong" })).status).toBe(400);
          expect((yield* hers.ask(connect, { ...account, accountId: "../user" })).status).toBe(400);
          cloudflare.down = true;
          expect((yield* hers.ask(connect, account)).status).toBe(503);
          cloudflare.down = false;
          expect(yield* provider).toMatchObject({ _tag: "None" });
          expect((yield* hers.events).asks).toHaveLength(1);

          expect((yield* hers.ask(connect, account)).status).toBe(204);
          yield* hers.answered;
          expect((yield* hers.events).asks).toEqual([]);
          expect(yield* provider).toMatchObject({ value: "cloudflare_workers_ai" });
          expect(savedBy(home.root)).not.toContain(account.token);

          const notHis = yield* his.says("Stop listening");
          expect(notHis.asks).toEqual([]);
          expect(notHis.said).toContain("Only the person who runs this Lumkin can disconnect");

          const { asks } = yield* hers.says("Stop listening");
          expect(asks).toMatchObject([{ kind: "disconnect", from: { kind: "cloudflare" } }]);
          const accepted = yield* hers.ask(
            `/threads/main/asks/${asks[0].toolCallId}/disconnect`,
            {},
          );
          expect(accepted.status).toBe(204);
          yield* hers.answered;
          expect(yield* provider).toMatchObject({ _tag: "None" });
          const again = yield* hers.says("Stop listening");
          expect(again.asks).toEqual([]);
          expect(again.said).toContain("Cloudflare isn't connected.");
        }),
      () => lumkinWith({ cloudflare: Cloudflare.layerAt(cloudflare.url) }),
    );
  }).pipe(Effect.scoped),
);

const upload = (
  home: Home,
  cookie: string,
  said: string | Uint8Array<ArrayBuffer>,
  mediaType = "audio/ogg",
) =>
  Effect.promise(async () => {
    const response = await fetch(`${home.url}/files`, {
      method: "POST",
      headers: { cookie, origin: home.url, "content-type": mediaType },
      body: said,
    });

    return JSON.parse(await response.text());
  });

const arrives = (person: Person, content: ReadonlyArray<unknown>) =>
  inDatabase(person, (database) =>
    database
      .prepare(
        `insert into queue (id, thread_id, data, created_at)
         select ?, threads.id, json_set(?, '$.authorId', people.id), 0
         from threads, people where main = 1 and owner = 1`,
      )
      .run(randomUUID(), JSON.stringify({ content })),
  );

it.live("gets the words of a recorded message before Lumkin reads it, and not of other audio", () =>
  Effect.gen(function* () {
    const cloudflare = yield* startCloudflare;

    yield* twoPeople(
      ([ana, ben], home) =>
        Effect.gen(function* () {
          const hers = yield* open(home, ana);
          const his = yield* open(home, ben);
          const heard = Effect.fnUntraced(function* (
            said: string,
            recorded = true,
            mediaType?: string,
          ) {
            const stored = yield* upload(home, his.cookie, said, mediaType);
            yield* arrives(ben, [{ type: "file", ...stored, ...(recorded ? { recorded } : {}) }]);
            yield* his.send("Well?");
            yield* his.answered;

            const { events } = yield* his.events;
            const inputs = events.filter(({ type }: { type: string }) => type === "input");

            return inputs.at(-2).data.content[0].transcript;
          });

          expect(yield* heard("Before it's connected")).toEqual({ missing: "not-connected" });
          expect((yield* hers.ask("/connections/cloudflare", account)).status).toBe(204);

          expect(yield* heard("Dinner at seven")).toEqual({ text: "Dinner at seven" });
          expect(yield* heard("A file", false)).toBeUndefined();
          expect(yield* heard("Look at this view", true, "video/mp4")).toEqual({
            text: "Look at this view",
          });
          expect(yield* heard("A film", false, "video/mp4")).toBeUndefined();
          expect(yield* heard("music")).toEqual({ text: "" });
          const usedUp = yield* heard("too much");
          expect(usedUp).toEqual({ missing: "used-up", until: expect.any(Number) });
          expect(usedUp.until % 86_400_000).toBe(0);
          const left = usedUp.until - (yield* Clock.currentTimeMillis);
          expect(left).toBeGreaterThan(0);
          expect(left).toBeLessThanOrEqual(86_400_000);
          expect(yield* heard("noise")).toEqual({ missing: "unusable" });
          expect(yield* heard("busy at first")).toEqual({ text: "Second try." });
          expect(cloudflare.runs).toEqual([
            "Dinner at seven",
            "Look at this view",
            "music",
            "too much",
            "noise",
            "busy at first",
            "busy at first",
          ]);

          const found = yield* inDatabase(ben, (database) =>
            database
              .prepare(
                `select count(*) as found from message_text
                 where text in ('Dinner at seven', 'Look at this view')`,
              )
              .get(),
          );
          expect(found).toMatchObject({ found: 2 });
        }),
      () => lumkinWith({ cloudflare: Cloudflare.layerAt(cloudflare.url) }),
    );
  }).pipe(Effect.scoped),
);

it.live("goes back to a recorded message once the operator connects Cloudflare", () =>
  Effect.gen(function* () {
    const cloudflare = yield* startCloudflare;

    yield* twoPeople(
      ([ana], home) =>
        Effect.gen(function* () {
          const hers = yield* open(home, ana);
          const calls = (id: string, words: string, name: string, args: unknown) => ({
            id,
            match: { textContains: words, hasToolResult: false },
            reply: [{ type: "tool_call", name, arguments: args }],
          });

          yield* setRules(hers.model, [
            calls("connect", "isn't set up", "connect", { service: "transcription" }),
            { id: "waiting", reply: [{ type: "text", text: "I can't listen yet." }] },
          ]);
          const stored = yield* upload(home, hers.cookie, "Move dinner to seven");
          yield* arrives(ana, [{ type: "file", ...stored, recorded: true }]);
          const { asks } = yield* hers.says("Well?");
          expect(asks).toMatchObject([{ kind: "transcription" }]);

          const { events } = yield* hers.events;
          const { seq } = events.find(({ type }: { type: string }) => type === "input");
          yield* setRules(hers.model, [
            calls("again", "<answer", "transcribe", { from_messages: [seq] }),
            { id: "done", reply: [{ type: "text", text: "Dinner is at seven." }] },
          ]);
          expect((yield* hers.ask("/connections/cloudflare", account)).status).toBe(204);
          yield* hers.answered;

          expect(cloudflare.runs).toEqual(["Move dinner to seven"]);
          expect(yield* lastResult(ana)).toContain(
            "transcribed automatically:\nMove dinner to seven",
          );
        }),
      () => lumkinWith({ cloudflare: Cloudflare.layerAt(cloudflare.url) }),
    );
  }).pipe(Effect.scoped),
);

it.live("transcribes an audio file only when Lumkin asks for its words", () =>
  Effect.gen(function* () {
    const cloudflare = yield* startCloudflare;

    yield* twoPeople(
      ([ana], home) =>
        Effect.gen(function* () {
          const hers = yield* open(home, ana);
          yield* hers.ask("/connections/cloudflare", account);

          const meeting = yield* upload(home, hers.cookie, "The meeting is on Friday");
          const later = yield* upload(home, hers.cookie, "Sent late");
          const noise = yield* upload(home, hers.cookie, "noise");
          const view = yield* upload(home, hers.cookie, "Look at this view", "video/mp4");
          const unheard = { recorded: true, transcript: { missing: "unavailable" } };
          const origin = { source: "telegram", ref: { chat: 7, message: 25, file: "late" } };

          for (const file of [
            meeting,
            { mediaType: "audio/mpeg", origin },
            { mediaType: "audio/mpeg", origin: { ...origin, ref: { chat: 7, message: 26 } } },
            noise,
            { ...view, ...unheard },
          ]) {
            yield* arrives(ana, [{ type: "file", ...file }]);
          }
          yield* hers.send("What do you make of these?");
          yield* hers.answered;
          expect(cloudflare.runs).toEqual([]);

          const { events } = yield* hers.events;
          const [file, late, missing, broken, round, words] = events
            .filter(({ type }: { type: string }) => type === "input")
            .map(({ seq }: { seq: number }) => seq);
          yield* inDatabase(ana, (database) =>
            database
              .prepare(
                `insert into events (id, thread_id, type, data, created_at)
                 select ?, id, 'tool-finished', ?, 0 from threads where main = 1`,
              )
              .run(
                randomUUID(),
                JSON.stringify({
                  toolCallId: "earlier",
                  isError: false,
                  content: [{ type: "file", ...later, origin }],
                }),
              ),
          );
          const transcribing = Effect.fnUntraced(function* (ids: ReadonlyArray<number>) {
            yield* setRules(hers.model, [
              {
                id: "transcribe",
                match: { textContains: "Go on", hasToolResult: false },
                reply: [
                  { type: "tool_call", name: "transcribe", arguments: { from_messages: ids } },
                ],
              },
              { id: "done", reply: [{ type: "text", text: "Done." }] },
            ]);

            return (yield* hers.says("Go on")).said;
          });

          const said = yield* transcribing([file, late, missing, round, words]);
          expect(said).toContain("transcribed automatically:\nThe meeting is on Friday");
          expect(said).toContain("transcribed automatically:\nSent late");
          expect(said).toContain(`Message ${missing}:\nIt isn't downloaded yet.`);
          expect(said).toContain(
            "You can't see its picture. What's said in it, transcribed automatically:\nLook at this view",
          );
          expect(said).toContain(`Message ${words}: there's no audio or video in it.`);
          expect(cloudflare.runs.toSorted()).toEqual([
            "Look at this view",
            "Sent late",
            "The meeting is on Friday",
          ]);

          expect(yield* transcribing([broken])).toContain("couldn't be transcribed");
        }),
      () => lumkinWith({ cloudflare: Cloudflare.layerAt(cloudflare.url) }),
    );
  }).pipe(Effect.scoped),
);

it.live("transcribes long recordings and videos in parts, without losing or repeating a word", () =>
  Effect.gen(function* () {
    const cloudflare = yield* startCloudflare;

    yield* twoPeople(
      ([ana], home) =>
        Effect.gen(function* () {
          const hers = yield* open(home, ana);
          yield* hers.ask("/connections/cloudflare", account);
          const seconds = 760;
          const words = Array.from({ length: seconds }, (_, index) => `w${index + 1}`).join(" ");
          const recording = counted(seconds);
          const film = yield* Effect.promise(() => filmOf(recording));
          const silent = yield* Effect.promise(() => filmOf(null));

          yield* arrives(ana, [
            { type: "file", ...(yield* upload(home, hers.cookie, recording)), recorded: true },
          ]);
          for (const sent of [film, silent]) {
            yield* arrives(ana, [
              { type: "file", ...(yield* upload(home, hers.cookie, sent, "video/x-matroska")) },
            ]);
          }
          yield* hers.send("Well?");
          yield* hers.answered;

          const { events } = yield* hers.events;
          const [first, ...videos] = events.filter(
            ({ type }: { type: string }) => type === "input",
          );
          expect(first.data.content[0].transcript).toEqual({ text: words });
          expect(cloudflare.runs).toHaveLength(3);

          yield* setRules(hers.model, [
            {
              id: "transcribe",
              match: { textContains: "Go on", hasToolResult: false },
              reply: [
                {
                  type: "tool_call",
                  name: "transcribe",
                  arguments: { from_messages: [videos[0].seq, videos[1].seq] },
                },
              ],
            },
            { id: "done", reply: [{ type: "text", text: "Done." }] },
          ]);
          const { said } = yield* hers.says("Go on");
          expect(said).toContain(`transcribed automatically:\n${words}\n`);
          expect(said).toContain("You can't see its picture. No speech was heard in it.");
          expect(cloudflare.runs).toHaveLength(6);
        }),
      () => lumkinWith({ cloudflare: Cloudflare.layerAt(cloudflare.url) }),
    );
  }).pipe(Effect.scoped),
);

it.live("shows only the operator what stopped transcription, until it works again", () =>
  Effect.gen(function* () {
    const cloudflare = yield* startCloudflare;

    yield* twoPeople(
      ([ana, ben], home) =>
        Effect.gen(function* () {
          const hers = yield* open(home, ana);
          const his = yield* open(home, ben);
          const check = "/connections/transcription/check";
          const problems = (cookie: string) =>
            Effect.promise(async () => {
              const response = await fetch(`${home.url}/connections`, {
                headers: { cookie },
              });
              const all: ReadonlyArray<{ kind: string; problem?: string | null }> = JSON.parse(
                await response.text(),
              );

              return all.flatMap(({ kind, problem }) =>
                kind === "transcription" ? [problem] : [],
              );
            });
          const heard = Effect.fnUntraced(function* (said: string) {
            const stored = yield* upload(home, his.cookie, said);
            yield* arrives(ben, [{ type: "file", ...stored, recorded: true }]);
            yield* his.send("Well?");
            yield* his.answered;

            const { events } = yield* his.events;
            const inputs = events.filter(({ type }: { type: string }) => type === "input");

            return inputs.at(-2).data.content[0].transcript;
          });

          expect(yield* problems(hers.cookie)).toEqual([]);
          expect((yield* hers.ask("/connections/cloudflare", account)).status).toBe(204);
          expect(yield* problems(hers.cookie)).toEqual([null]);

          cloudflare.refusing = [401, 10000];
          expect(yield* heard("One")).toEqual({ missing: "refused" });
          expect(yield* problems(hers.cookie)).toEqual(["refused"]);
          expect(yield* problems(his.cookie)).toEqual([]);

          cloudflare.refusing = [403, 3023];
          expect(yield* heard("Two")).toEqual({ missing: "account" });
          expect(yield* problems(hers.cookie)).toEqual(["account"]);

          cloudflare.refusing = [410, 5028];
          expect(yield* heard("Three")).toEqual({ missing: "outdated" });
          expect(yield* problems(hers.cookie)).toEqual(["account"]);

          cloudflare.refusing = [403, 3023];
          expect((yield* his.ask(check, {})).status).toBe(403);
          expect(JSON.parse((yield* hers.ask(check, {})).text)).toEqual({ works: false });
          expect(yield* problems(hers.cookie)).toEqual(["account"]);
          cloudflare.refusing = null;
          expect(JSON.parse((yield* hers.ask(check, {})).text)).toEqual({ works: true });
          expect(yield* problems(hers.cookie)).toEqual([null]);

          cloudflare.refusing = [401, 10000];
          yield* heard("Four");
          expect(yield* problems(hers.cookie)).toEqual(["refused"]);
          cloudflare.refusing = null;
          expect((yield* hers.ask("/connections/cloudflare", account)).status).toBe(204);
          expect(yield* problems(hers.cookie)).toEqual([null]);

          cloudflare.refusing = [401, 10000];
          yield* heard("Five");
          cloudflare.refusing = null;
          expect(yield* heard("Six")).toEqual({ text: "Six" });
          expect(yield* problems(hers.cookie)).toEqual([null]);
        }),
      () => lumkinWith({ cloudflare: Cloudflare.layerAt(cloudflare.url) }),
    );
  }).pipe(Effect.scoped),
);
