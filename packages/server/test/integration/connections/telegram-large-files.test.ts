import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  Clock,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Redacted,
  Schedule,
  Stream,
} from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { Telegram } from "#connections/telegram.ts";
import { Environment } from "#environment/environment.ts";
import * as LocalEnvironment from "#environment/local.ts";
import * as LocalFiles from "#files/local.ts";
import { FileStore } from "#files/store.ts";
import { MaxUploadBytes } from "#files/uploads.ts";
import { Member } from "#member/member.ts";
import { loadFiles } from "#thread/attachments.ts";
import { decline } from "#thread/answers.ts";
import { openAsks } from "#thread/asks.ts";
import { alreadyAskedResult, askedResult, runCalls } from "#thread/calls.ts";
import { largeFilesAllowed, largeFilesResult } from "#telegram/inbox.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { readEvents } from "#thread/events.ts";
import { startThread } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import { fetchFiles } from "#tools/fetch-files.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import { toListeners } from "#updates.ts";
import { savedBy } from "../home.ts";
import { inNewDataDirectory, main, owner, serverDatabase } from "../new-database.ts";
import { startTelegramApi } from "./telegram-api.ts";
import { appKey, telegramForApps } from "./telegram-app.ts";

const megabyte = 1024 ** 2;
const bot = { token: Redacted.make("123:fake"), username: "lumkin_home_bot" };

const chunk = new Uint8Array(megabyte).fill(7);
const film = Stream.range(1, 25).pipe(Stream.map(() => chunk));

const sending = (message: number, name: string, size?: number) => ({
  type: "file" as const,
  mediaType: "video/quicktime",
  ...(size === undefined ? {} : { size }),
  name,
  origin: { source: "telegram", ref: { chat: 7, message, file: `file-${message}` } },
});

type Sending = ReturnType<typeof sending>;

const fetched = Effect.fnUntraced(function* (
  files: ReadonlyArray<Sending>,
  threadId: string = main,
  callId = "call",
) {
  const sql = yield* SqlClient.SqlClient;
  const insert = (id: string, type: string, data: unknown) =>
    sql<{ readonly seq: number }>`
      insert into events (id, thread_id, type, data, created_at)
      values (${crypto.randomUUID()}, ${threadId}, ${type}, ${JSON.stringify(data)}, 0)
      returning seq
    `.pipe(Effect.map(([row]) => row?.seq ?? 0));
  const seq = yield* insert("input", "input", {
    queueId: "queued",
    authorId: owner,
    receivedAt: 0,
    content: files,
  });
  const claim = Option.getOrThrow(yield* claimThread());
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof fetchFiles.run>>>();
  const tool: RegisteredTool = {
    ...fetchFiles,
    run: (args: typeof fetchFiles.parameters.Type, context) =>
      Effect.provide(fetchFiles.run(args, context), services),
  };

  yield* runCalls(
    claim,
    [{ type: "toolCall", id: callId, name: "fetch_files", arguments: { from_messages: [seq] } }],
    [tool],
  );
  yield* releaseClaim(claim);
  const finished = (yield* readEvents(threadId, seq)).find(({ type }) => type === "tool-finished");

  if (finished?.type !== "tool-finished") {
    return yield* Effect.die("The call didn't finish.");
  }
  const { content, isError } = finished.data;

  return {
    seq,
    isError,
    finished,
    said: content.flatMap((part) => (part.type === "text" ? [part.text] : [])),
    files: content.flatMap((part) => (part.type === "file" && "hash" in part ? [part] : [])),
  };
});

const Workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return LocalEnvironment.layerAt(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

const lumkin = (url: string, app: ReturnType<typeof telegramForApps>) =>
  Layer.mergeAll(Workspace, inProcess, toListeners, NodeServices.layer).pipe(
    Layer.provideMerge(
      inNewDataDirectory(
        Layer.mergeAll(serverDatabase(url, app.layer), LocalOutputs.layer, LocalFiles.layer),
      ),
    ),
  );

const connected = Effect.gen(function* () {
  const telegram = yield* Telegram;

  yield* telegram.connect(bot);
  yield* telegram.saveApp(yield* telegram.signInApp(appKey, bot.token));

  return telegram;
});

const sizeOf = <E, R>(contents: Stream.Stream<Uint8Array, E, R>) =>
  Stream.runFold(
    contents,
    () => 0,
    (size, { length }) => size + length,
  );

const whileTimePasses = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    effect,
    TestClock.adjust(Duration.seconds(10)).pipe(
      Effect.andThen(TestClock.withLive(Effect.sleep(Duration.millis(5)))),
      Effect.forever,
    ),
  );

const hosted = {
  "file-1": { path: "documents/small.mov", bytes: new Uint8Array([1, 2, 3]) },
  "file-2": { path: "documents/big.mov", bytes: chunk, tooBig: true },
};

it.live("gets a file over 20 MB with the app's key, and keeps it out of what the model reads", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramApi(Redacted.value(bot.token), hosted);
    const app = telegramForApps(bot.token, { "7/3": film });

    yield* Effect.gen(function* () {
      yield* connected;
      const { said, files, isError, finished, seq } = yield* fetched([
        sending(3, "trip.mov", 25 * megabyte),
      ]);
      const [file] = files;
      const hash = file?.hash ?? "";

      expect(isError).toBe(false);
      expect(file).toMatchObject({ name: "trip.mov", size: 25 * megabyte });
      expect(said).toEqual([
        `Message ${seq}:`,
        `It's at attachments/${hash.slice(0, 8)}/trip.mov.`,
      ]);
      expect(yield* sizeOf((yield* FileStore).get(hash))).toBe(25 * megabyte);
      expect(
        yield* sizeOf((yield* Environment).readFile(`attachments/${hash.slice(0, 8)}/trip.mov`)),
      ).toBe(25 * megabyte);
      expect((yield* loadFiles([finished])).size).toBe(0);
      expect(api.looked).toEqual([]);
      expect(app.state.open).toBe(0);

      const saved = savedBy((yield* Member).folder);
      expect(saved).toContain("trip.mov");
      for (const secret of [Redacted.value(appKey.hash), "the-session"]) {
        expect(saved).not.toContain(secret);
      }
    }).pipe(Effect.provide(lumkin(api.url, app)));
  }).pipe(Effect.scoped),
);

it.live("never shows a large file to the model, even a kind it can read", () =>
  Effect.gen(function* () {
    const app = telegramForApps(bot.token, { "7/3": film });

    yield* Effect.gen(function* () {
      yield* connected;
      const { finished } = yield* fetched([
        { ...sending(3, "scan.pdf", 25 * megabyte), mediaType: "application/pdf" },
      ]);

      expect((yield* loadFiles([finished])).size).toBe(0);
    }).pipe(Effect.provide(lumkin("http://127.0.0.1:9", app)));
  }).pipe(Effect.scoped),
);

it.live(
  "asks the bot for small files, and the app for one that turns out to be too big for the bot",
  () =>
    Effect.gen(function* () {
      const api = yield* startTelegramApi(Redacted.value(bot.token), hosted);
      const app = telegramForApps(bot.token, { "7/1": film, "7/2": film });

      yield* Effect.gen(function* () {
        yield* connected;
        const { files } = yield* fetched([sending(1, "small.mov", 3), sending(2, "big.mov")]);

        expect(files.map(({ name, size }) => ({ name, size }))).toEqual([
          { name: "small.mov", size: 3 },
          { name: "big.mov", size: 25 * megabyte },
        ]);
        expect(api.looked).toEqual(["file-1", "file-2"]);
        expect(app.opened).toEqual(["7/2"]);
      }).pipe(Effect.provide(lumkin(api.url, app)));
    }).pipe(Effect.scoped),
);

it.live("asks the owner for a key when there's none, or Telegram turned it down", () =>
  Effect.gen(function* () {
    const app = telegramForApps(bot.token, { "7/3": film });

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const telegram = yield* Telegram;
      yield* telegram.connect(bot);
      const trip = [sending(3, "trip.mov", 25 * megabyte)];

      const member = yield* fetched(trip, main, "theirs").pipe(
        Effect.provideService(Member, { ...(yield* Member), id: crypto.randomUUID() }),
      );
      expect(member).toMatchObject({
        isError: true,
        said: [
          `Message ${member.seq}:\nCouldn't get "trip.mov": Telegram only gives Lumkin files up to 20 MB. Only the person who runs this Lumkin can set up bigger ones, once for everyone. Ask the owner to attach it on Lumkin's page instead.`,
        ],
      });
      expect(yield* openAsks(main)).toEqual([]);

      expect((yield* fetched(trip, main, "first")).said).toEqual([askedResult]);
      expect(yield* openAsks(main)).toEqual([{ toolCallId: "first", kind: "large-files" }]);
      expect((yield* fetched(trip, main, "again")).said).toEqual([alreadyAskedResult]);

      yield* decline(main, "first");
      expect((yield* fetched(trip, main, "later")).said).toEqual([askedResult]);

      yield* telegram.saveApp(yield* telegram.signInApp(appKey, bot.token));
      yield* largeFilesAllowed();
      expect(yield* openAsks(main)).toEqual([]);
      expect(yield* sql`select answer, result from asks where answer = 'connected'`).toEqual([
        { answer: "connected", result: largeFilesResult },
      ]);

      app.state.keyWorks = false;
      expect((yield* fetched(trip, main, "refused")).said).toEqual([askedResult]);
      expect(yield* telegram.app).toEqual(Option.none());
      expect(app.opened).toEqual([]);
    }).pipe(Effect.provide(lumkin("http://127.0.0.1:9", app)));
  }).pipe(Effect.scoped),
);

it.live("says how to ask for a key when it got the other files", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramApi(Redacted.value(bot.token), hosted);
    const app = telegramForApps(bot.token);

    yield* Effect.gen(function* () {
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      const { files, said, isError } = yield* fetched([
        sending(1, "small.mov", 3),
        sending(3, "trip.mov", 25 * megabyte),
      ]);

      expect(isError).toBe(false);
      expect(files).toHaveLength(1);
      expect(said.at(-1)).toBe(
        `Couldn't get "trip.mov": Telegram only gives Lumkin files up to 20 MB. To ask the owner to set up bigger ones, fetch this message on its own.`,
      );
      expect(yield* openAsks(main)).toEqual([]);
    }).pipe(Effect.provide(lumkin(api.url, app)));
  }).pipe(Effect.scoped),
);

it.live("signs in again when Telegram ended the session, and forgets it all on disconnecting", () =>
  Effect.gen(function* () {
    const app = telegramForApps(bot.token, { "7/3": film });

    yield* Effect.gen(function* () {
      const telegram = yield* connected;
      const trip = [sending(3, "trip.mov", 25 * megabyte)];

      app.endSession();
      expect((yield* fetched(trip)).isError).toBe(false);
      expect((yield* fetched(trip)).isError).toBe(false);
      expect(app.signIns).toHaveLength(2);

      yield* telegram.forget;
      expect(yield* telegram.app).toEqual(Option.none());
    }).pipe(Effect.provide(lumkin("http://127.0.0.1:9", app)));
  }).pipe(Effect.scoped),
);

it.live("signs in as the new bot once another one is connected", () =>
  Effect.gen(function* () {
    const app = telegramForApps(bot.token, { "7/3": film });

    yield* Effect.gen(function* () {
      const telegram = yield* connected;
      const saved = Option.getOrThrow(yield* telegram.app);

      yield* telegram.saveApp({
        ...saved,
        session: saved.session === null ? null : { ...saved.session, bot: "999" },
      });
      expect((yield* fetched([sending(3, "trip.mov", 25 * megabyte)])).isError).toBe(false);
      expect(app.signIns).toHaveLength(2);
    }).pipe(Effect.provide(lumkin("http://127.0.0.1:9", app)));
  }).pipe(Effect.scoped),
);

it.live("waits as long as a file keeps coming, and gives up a minute after it stops", () =>
  Effect.gen(function* () {
    const app = telegramForApps(bot.token, {
      "7/3": Stream.schedule(film, Schedule.spaced(Duration.seconds(50))),
      "7/4": Stream.concat(Stream.make(chunk), Stream.never),
    });

    yield* Effect.gen(function* () {
      yield* connected;
      const slow = yield* whileTimePasses(fetched([sending(3, "slow.mov", 25 * megabyte)]));
      expect(slow.files).toHaveLength(1);

      const from = yield* Clock.currentTimeMillis;
      const stuck = yield* whileTimePasses(fetched([sending(4, "stuck.mov", 25 * megabyte)]));
      expect((yield* Clock.currentTimeMillis) - from).toBeLessThan(120_000);
      expect(stuck.said).toEqual([
        `Message ${stuck.seq}:
Couldn't get "stuck.mov": Telegram didn't answer. Try again later.`,
      ]);
      expect(app.state.open).toBe(0);
      expect(
        (yield* (yield* FileSystem.FileSystem).readDirectory((yield* Member).folder, {
          recursive: true,
        })).filter((name) => name.endsWith(".partial")),
      ).toEqual([]);
    }).pipe(Effect.provide(lumkin("http://127.0.0.1:9", app)));
  }).pipe(Effect.provide(TestClock.layer()), Effect.scoped),
);

it.live("gets one large file at a time, without counting the wait as a stall", () =>
  Effect.gen(function* () {
    const slowly = Stream.schedule(film, Schedule.spaced(Duration.seconds(10)));
    const app = telegramForApps(bot.token, { "7/3": slowly, "7/4": slowly });

    yield* Effect.gen(function* () {
      const telegram = yield* connected;
      const sizes = yield* whileTimePasses(
        Effect.forEach(
          [3, 4],
          (message) => sizeOf(telegram.largeFile(bot.token, { chat: 7, message })),
          { concurrency: "unbounded" },
        ),
      );

      expect(sizes).toEqual([25 * megabyte, 25 * megabyte]);
      expect(app.state.mostOpen).toBe(1);
    }).pipe(Effect.provide(lumkin("http://127.0.0.1:9", app)));
  }).pipe(Effect.provide(TestClock.layer()), Effect.scoped),
);

it.live("doesn't start on a file the disk has no room for, or keep one over the limit", () =>
  Effect.gen(function* () {
    const app = telegramForApps(bot.token, { "7/3": film });

    yield* Effect.gen(function* () {
      yield* connected;
      const huge = yield* fetched([sending(3, "huge.mov", 1e15)]).pipe(
        Effect.provideService(MaxUploadBytes, 2e15),
      );
      expect(huge.said[0]).toContain("there isn't enough room on the server's disk");
      expect(app.opened).toEqual([]);

      const over = yield* fetched([sending(3, "over.mov", 22 * megabyte)]).pipe(
        Effect.provideService(MaxUploadBytes, 23 * megabyte),
      );
      expect(over.said).toEqual([
        `Message ${over.seq}:
Couldn't get "over.mov": Lumkin takes files up to 23 MB.`,
      ]);
      expect(app.opened).toEqual(["7/3"]);
    }).pipe(Effect.provide(lumkin("http://127.0.0.1:9", app)));
  }).pipe(Effect.scoped),
);

it.live("doesn't put a group's large file in the owner's workspace", () =>
  Effect.gen(function* () {
    const app = telegramForApps(bot.token, { "7/3": film });

    yield* Effect.gen(function* () {
      yield* connected;
      const { files, said, seq } = yield* fetched(
        [sending(3, "trip.mov", 25 * megabyte)],
        yield* startThread(),
      );

      expect(files).toHaveLength(1);
      expect(said).toEqual([`Message ${seq}:`]);
    }).pipe(Effect.provide(lumkin("http://127.0.0.1:9", app)));
  }).pipe(Effect.scoped),
);
