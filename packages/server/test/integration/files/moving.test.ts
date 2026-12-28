import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, type Scope } from "effect";

import {
  eventually,
  type Home,
  newHome,
  type Person,
  savedBy,
  twoPeople,
  using,
  whileRunning,
} from "../home.ts";
import { calls, startEmulator } from "../emulator.ts";
import { startBreakableObjectStore, startObjectStore } from "./object-store.ts";

const server = { kind: "server" };
const inBucket = (address: string) => ({
  kind: "bucket",
  name: "family",
  host: new URL(address).host,
});
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
const onDisk = ({ folder }: Person, text: string) =>
  join(folder, "files", hashOf(text).slice(0, 2), hashOf(text));
const filesIn = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /^[0-9a-f]{64}$/.test(entry.name))
    .map(({ name }) => name)
    .toSorted();
const tagsIn = (folder: string) =>
  existsSync(join(folder, "places")) ? readdirSync(join(folder, "places")) : [];
const hashes = (...texts: ReadonlyArray<string>) => texts.map(hashOf).toSorted();

const pageOf = Effect.fnUntraced(function* (home: Home, person: Person) {
  const page = yield* using(home, person);
  const parsed = (asked: ReturnType<typeof page.ask>) =>
    Effect.map(asked, ({ status, text }) => ({
      status,
      body: text === "" ? null : JSON.parse(text),
    }));
  const status = Effect.map(parsed(page.ask("/connections/files")), ({ body }) => body);

  return {
    ...page,
    status,
    becomes: (wanted: object) =>
      eventually(
        Effect.flatMap(status, (now) => Effect.try(() => expect(now).toMatchObject(wanted))),
      ),
    reads: (text: string) =>
      Effect.map(page.ask(`/files/${hashOf(text)}`), (read) =>
        expect(read).toMatchObject({ status: 200, text }),
      ),
    useBucket: (address: string, given: object = {}) =>
      parsed(
        page.ask("/connections/files/bucket", {
          address,
          name: "family",
          region: "us-east-1",
          keyId: "test-key",
          key: "test-secret",
          ...given,
        }),
      ),
    useServer: parsed(page.ask("/connections/files/server", {})),
    deleteOld: parsed(page.ask("/connections/files/old", undefined, page.cookie, "DELETE")),
  };
});

const both = <A, E>(
  test: (
    hers: Effect.Success<ReturnType<typeof pageOf>>,
    his: Effect.Success<ReturnType<typeof pageOf>>,
    people: readonly [Person, Person],
  ) => Effect.Effect<A, E, Scope.Scope>,
) =>
  twoPeople((people, home) =>
    Effect.gen(function* () {
      return yield* test(yield* pageOf(home, people[0]), yield* pageOf(home, people[1]), people);
    }),
  );

it.live("moves everyone's files to a bucket by asking, then deletes the old copies", () =>
  Effect.gen(function* () {
    const store = yield* startObjectStore;
    const model = yield* startEmulator([
      {
        id: "asks-to-delete",
        times: 1,
        match: { textContains: "call connect with" },
        reply: [
          {
            type: "tool_call",
            name: "settings__connect",
            arguments: { service: "files", message: "Connect files?" },
          },
        ],
      },
      {
        id: "connects",
        times: 1,
        match: { textContains: "Keep my files" },
        reply: [
          {
            type: "tool_call",
            name: "settings__connect",
            arguments: { service: "files", message: "Connect files?" },
          },
        ],
      },
      { id: "reply", reply: [{ type: "text", text: "Done." }] },
    ]);

    yield* both((hers, his, [ana, ben]) =>
      Effect.gen(function* () {
        const asks = Effect.map(hers.events, ({ asks }) => asks);
        const place = inBucket(store.address);

        yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
        yield* hers.upload("Her tickets");
        yield* hers.upload("Shared words");
        yield* his.upload("His recipe");
        yield* his.upload("Shared words");

        expect((yield* his.ask("/connections/files")).status).toBe(403);
        expect((yield* his.useBucket(store.address)).status).toBe(403);
        expect((yield* his.useServer).status).toBe(403);
        expect((yield* his.deleteOld).status).toBe(403);
        expect(yield* hers.status).toEqual({ _tag: "Kept", place: server });

        yield* hers.send("Keep my files in my bucket");
        yield* eventually(Effect.filterOrFail(asks, (asks) => asks.length === 1));
        expect((yield* hers.useBucket(store.address)).status).toBe(200);
        yield* hers.becomes({ _tag: "Moved", place, old: server, files: 4, size: 45, lost: 0 });

        expect(filesIn(join(store.folder, "people", ana.id))).toEqual(
          hashes("Her tickets", "Shared words"),
        );
        expect(filesIn(join(store.folder, "people", ben.id))).toEqual(
          hashes("His recipe", "Shared words"),
        );
        expect(filesIn(ana.folder)).toHaveLength(2);

        yield* his.upload("Sent later");
        expect(filesIn(ben.folder)).toHaveLength(2);
        yield* his.reads("Sent later");

        yield* eventually(
          Effect.filterOrFail(hers.events, ({ asks, events }) => {
            const answers = events.filter(({ type }: { type: string }) => type === "answered");

            return asks.length === 1 && answers.length === 1;
          }),
        );
        expect((yield* hers.deleteOld).status).toBe(200);
        yield* hers.becomes({ _tag: "Kept", place });
        yield* eventually(Effect.filterOrFail(asks, (asks) => asks.length === 0));
        expect((yield* hers.deleteOld).status).toBe(409);

        expect(filesIn(ana.folder)).toEqual([]);
        expect(filesIn(ben.folder)).toEqual([]);
        yield* hers.reads("Her tickets");
        yield* hers.reads("Shared words");
        yield* his.reads("Shared words");
        yield* his.reads("His recipe");
        expect((yield* hers.ask(`/files/${hashOf("His recipe")}`)).status).toBe(404);
        const told = JSON.stringify(yield* calls(model.url));
        expect(told).toContain("in the bucket family");
        expect(told).not.toContain(new URL(store.address).host);
        expect(savedBy(ana.folder)).not.toContain("test-secret");
        expect(savedBy(join(ana.folder, "..", ".."))).not.toContain("test-secret");
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("reads a picture from the bucket once for a reply, however many steps it takes", () =>
  Effect.gen(function* () {
    const store = yield* startBreakableObjectStore;
    const model = yield* startEmulator([
      {
        id: "checks-the-time",
        times: 2,
        match: { textContains: "What is this?" },
        reply: [{ type: "tool_call", name: "current_time", arguments: {} }],
      },
      { id: "reply", reply: [{ type: "text", text: "A picture." }] },
    ]);

    yield* both((hers) =>
      Effect.gen(function* () {
        const text = "Not really a picture";
        const reads: Array<string> = [];

        yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
        yield* hers.useBucket(store.address);
        yield* hers.becomes({ _tag: "Kept", place: inBucket(store.address) });
        const { hash } = yield* hers.upload(text);
        store.breaks.when = ({ method, path }) => {
          if (method === "GET" && path.includes(hash)) {
            reads.push(path);
          }
          return false;
        };

        for (const turns of [1, 2]) {
          yield* hers.ask("/threads/main/messages", {
            content: [
              { type: "text", text: "What is this?" },
              ...(turns === 1 ? [{ type: "file", hash }] : []),
            ],
          });
          yield* hers.settled(turns);
        }
        expect(yield* calls(model.url)).toHaveLength(4);
        const forTheWorkspace = 1;
        const forEachReply = 1;
        expect(reads).toHaveLength(forTheWorkspace + 2 * forEachReply);
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("says what's wrong with a bucket, and moves nothing", () =>
  Effect.gen(function* () {
    const store = yield* startObjectStore;

    yield* both((hers, _, [ana]) =>
      Effect.gen(function* () {
        yield* hers.upload("Her tickets");
        const why = (address: string, given: object = {}) =>
          Effect.map(hers.useBucket(address, given), ({ status, body }) => [status, body?.why]);

        expect(yield* why(store.address, { key: "wrong" })).toEqual([422, "key"]);
        expect(yield* why(store.address, { keyId: "wrong" })).toEqual([422, "key"]);
        expect(yield* why(store.address, { name: "nobody" })).toEqual([422, "bucket"]);
        expect(yield* why(store.address, { name: "../family" })).toEqual([422, "bucket"]);
        expect(yield* why(store.address, { region: "mars" })).toEqual([422, "region"]);
        expect(yield* why(store.address, { region: "", key: "wrong" })).toEqual([422, "key"]);
        expect(yield* why("not an address")).toEqual([422, "address"]);
        yield* store.stop;
        expect(yield* why(store.address)).toEqual([422, "address"]);

        expect(yield* hers.status).toEqual({ _tag: "Kept", place: server });
        expect(filesIn(ana.folder)).toEqual(hashes("Her tickets"));
        expect(filesIn(store.folder)).toEqual([]);
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("carries on after a restart, and every file opens in the meantime", () =>
  Effect.gen(function* () {
    const store = yield* startBreakableObjectStore;
    const { home, people } = yield* newHome;
    const place = inBucket(store.address);
    const texts = ["First", "Second", "Third"];

    yield* whileRunning(
      home,
      Effect.gen(function* () {
        const hers = yield* pageOf(home, people[0]);

        for (const text of texts) {
          yield* hers.upload(text);
        }
        const [first = ""] = (yield* Effect.promise(async () => texts.map(hashOf))).toSorted();
        store.breaks.when = ({ method, path }) =>
          method === "PUT" &&
          path.includes("/people/") &&
          !path.includes(first) &&
          texts.some((text) => path.includes(hashOf(text)));
        yield* hers.useBucket(store.address);
        yield* hers.becomes({ _tag: "Moving", place, total: 16, stopped: "unavailable" });

        yield* hers.upload("Sent meanwhile");
        yield* Effect.forEach([...texts, "Sent meanwhile"], hers.reads);
        expect((yield* hers.deleteOld).status).toBe(409);
      }),
    );
    store.breaks.when = () => false;
    yield* whileRunning(
      home,
      Effect.gen(function* () {
        const hers = yield* pageOf(home, people[0]);

        yield* hers.becomes({ _tag: "Moved", place, files: 4, lost: 0 });
        expect(filesIn(store.folder)).toEqual(hashes(...texts, "Sent meanwhile"));
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("leaves out damaged and missing files, says how many, and never deletes them", () =>
  Effect.gen(function* () {
    const store = yield* startObjectStore;

    yield* both((hers, _, [ana]) =>
      Effect.gen(function* () {
        for (const text of ["Fine", "Damaged", "Missing"]) {
          yield* hers.upload(text);
        }
        writeFileSync(onDisk(ana, "Damaged"), "Changed");
        rmSync(onDisk(ana, "Missing"));

        yield* hers.useBucket(store.address);
        yield* hers.becomes({ _tag: "Moved", files: 3, lost: 2 });
        expect(filesIn(store.folder)).toEqual(hashes("Fine"));

        yield* hers.deleteOld;
        yield* hers.becomes({ _tag: "Kept" });
        expect(filesIn(ana.folder)).toEqual(hashes("Damaged"));
        yield* hers.reads("Fine");
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("keeps every old copy when the new place has lost a file since", () =>
  Effect.gen(function* () {
    const store = yield* startObjectStore;

    yield* both((hers, _, [ana]) =>
      Effect.gen(function* () {
        yield* hers.upload("Fine");
        yield* hers.upload("Lost since");
        yield* hers.useBucket(store.address);
        yield* hers.becomes({ _tag: "Moved" });
        rmSync(join(store.folder, "people", ana.id, "files", hashOf("Lost since")));

        yield* hers.deleteOld;
        yield* eventually(
          Effect.sync(() => filesIn(store.folder)).pipe(
            Effect.filterOrFail((files) => files.length === 2),
          ),
        );
        yield* hers.becomes({ _tag: "Moved", files: 2, lost: 0 });
        expect(filesIn(ana.folder)).toEqual(hashes("Fine", "Lost since"));
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("moves back to the server, even partway", () =>
  Effect.gen(function* () {
    const store = yield* startBreakableObjectStore;

    yield* both((hers, _, [ana]) =>
      Effect.gen(function* () {
        yield* hers.upload("First");
        yield* hers.upload("Second");
        store.breaks.when = ({ method, path }) =>
          method === "PUT" && path.includes(hashOf("Second"));
        yield* hers.useBucket(store.address);
        yield* hers.becomes({ _tag: "Moving", stopped: "unavailable" });
        yield* hers.upload("Third");
        expect(existsSync(onDisk(ana, "Third"))).toBe(false);

        expect((yield* hers.useServer).status).toBe(200);
        yield* hers.becomes({ _tag: "Moved", place: server, files: 3, lost: 0 });
        expect(tagsIn(store.folder)).toHaveLength(1);
        let refused = 0;
        store.breaks.when = ({ method, path }) =>
          method === "DELETE" && path.includes("/places/") && ++refused <= 3;
        yield* hers.deleteOld;
        yield* hers.becomes({ _tag: "Kept", place: server });
        expect(refused).toBe(4);
        expect(filesIn(store.folder)).toEqual([]);
        expect(tagsIn(store.folder)).toEqual([]);
        yield* Effect.forEach(["First", "Second", "Third"], hers.reads);
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("knows a bucket it already uses under another address, so it never deletes from it", () =>
  Effect.gen(function* () {
    const store = yield* startObjectStore;
    const elsewhere = store.address.replace("127.0.0.1", "localhost");

    yield* both((hers) =>
      Effect.gen(function* () {
        yield* hers.upload("Her tickets");
        yield* hers.useBucket(store.address);
        yield* hers.becomes({ _tag: "Moved" });
        yield* hers.deleteOld;
        yield* hers.becomes({ _tag: "Kept", place: inBucket(store.address) });

        expect(yield* hers.useBucket(elsewhere)).toMatchObject({
          status: 200,
          body: { _tag: "Kept", place: inBucket(store.address) },
        });
        expect(tagsIn(store.folder)).toHaveLength(1);
        expect(filesIn(store.folder)).toEqual(hashes("Her tickets"));
        yield* hers.reads("Her tickets");
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("keeps a file that was still arriving during the whole move", () =>
  Effect.gen(function* () {
    const store = yield* startObjectStore;
    const { home, people } = yield* newHome;

    yield* whileRunning(
      home,
      Effect.gen(function* () {
        const hers = yield* pageOf(home, people[0]);
        const body = new TransformStream<Uint8Array, Uint8Array>();
        const writer = body.writable.getWriter();
        const bytes = new TextEncoder().encode("Slowly");
        const arriving = fetch(`${home.url}/files`, {
          method: "POST",
          headers: { cookie: hers.cookie, origin: home.url, "content-type": "text/plain" },
          body: body.readable,
          duplex: "half",
        });

        yield* hers.upload("Already here");
        yield* Effect.promise(() => writer.write(bytes.slice(0, 3)));
        yield* eventually(
          Effect.sync(() => readdirSync(join(people[0].folder, "files"))).pipe(
            Effect.filterOrFail((names) => names.some((name) => name.endsWith(".partial"))),
          ),
        );
        yield* hers.useBucket(store.address);
        yield* hers.becomes({ _tag: "Moved" });
        yield* hers.deleteOld;
        yield* hers.becomes({ _tag: "Kept", place: inBucket(store.address) });

        yield* Effect.promise(() => writer.write(bytes.slice(3)));
        yield* Effect.promise(() => writer.close());
        expect((yield* Effect.promise(() => arriving)).status).toBe(201);
        yield* hers.reads("Slowly");
        expect(filesIn(store.folder)).toEqual(hashes("Already here", "Slowly"));
      }),
    );
  }).pipe(Effect.scoped),
);
