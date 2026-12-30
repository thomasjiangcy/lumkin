import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { userInfo } from "node:os";
import { basename, dirname } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpRouter, HttpServerResponse } from "effect/http";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { operatorId } from "#control/members.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import { acceptAsk, declineAsk, openAsk, openAsks } from "#thread/asks.ts";
import { answer, newKey } from "#machines/keys.ts";
import { IdentityFile, identityFile, sandboxFolderIn } from "#machines/identity.ts";
import { JoinCodes } from "#machines/join-codes.ts";
import { allMachines, remove, rename, share } from "#machines/machines.ts";
import { newSession } from "#login/sessions.ts";
import { script } from "#machines/install.ts";
import { builds } from "#releases/builds.ts";
import { Releases } from "#releases/releases.ts";
import { disconnect } from "#connections/disconnect.ts";
import { Online } from "#machines/online.ts";
import { listMachines, removeMachine, renameMachine, shareMachine } from "#tools/machines.ts";
import type { Content } from "@lumkin/api/content.ts";
import { version } from "#version.ts";
import { freePort, homeWithoutSandboxes, run, runShell, runUntil } from "../system/lumkin.ts";
import { inNewDataDirectory, main, nothing, ServerDatabase } from "./new-database.ts";
import { machine } from "./online-machine.ts";
import { downloads, imageOf, ready, runsHere, setupWith } from "./sandbox-setup.ts";
import { facts, hearing, sayHello, setUpWith } from "./machine-client.ts";
import {
  asBen,
  TestServer,
  showCard,
  newJoinCode,
  open,
  greet,
  join,
  machines,
  passing,
} from "./machine-server.ts";
import { ServerForOne } from "./one-person.ts";

const answered = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly answered: string }>`
    delete from queue where kind = 'card-answer' and thread_id = ${main}
    returning data -> 'answered' as answered
  `;

  return rows.map(({ answered }) => JSON.parse(answered));
});

it.live("joins a machine once per code, and gives a second one its own name", () =>
  Effect.gen(function* () {
    const refused = { type: "refused", reason: "code" };
    const first = yield* newJoinCode;

    expect((yield* join(newKey(), first.code)).admission).toEqual({
      type: "welcome",
      name: "optiplex",
    });
    expect((yield* join(newKey(), first.code)).admission).toEqual(refused);

    const second = yield* newJoinCode;
    expect((yield* join(newKey(), second.code.toLowerCase())).admission).toEqual({
      type: "welcome",
      name: "optiplex 2",
    });

    const expired = yield* newJoinCode;
    yield* TestClock.adjust("10 minutes");

    expect((yield* join(newKey(), expired.code)).admission).toEqual(refused);
    expect(yield* machines).toMatchObject([
      { name: "optiplex", ...facts },
      { name: "optiplex 2", ...facts },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("lets a machine join again with the same key, without adding it twice", () =>
  Effect.gen(function* () {
    const key = newKey();
    const welcome = { type: "welcome", name: "optiplex" };
    const { code } = yield* newJoinCode;

    expect((yield* join(key, code)).admission).toEqual(welcome);
    yield* answered;
    expect((yield* join(key, code)).admission).toEqual(welcome);
    expect((yield* join(key, "AAAA-AAAA-AAAA")).admission).toEqual(welcome);
    expect(yield* answered).toEqual([]);

    const later = yield* newJoinCode;
    expect((yield* join(key, later.code)).admission).toEqual(welcome);
    expect(yield* answered).toMatchObject([
      { toolCallId: later.toolCallId, connected: { kind: "machine", name: "optiplex" } },
    ]);
    const [{ id } = { id: nothing }, ...others] = yield* machines;
    expect(others).toEqual([]);

    yield* remove(id);
    const last = yield* newJoinCode;
    expect((yield* join(key, last.code)).admission).toEqual({
      type: "refused",
      reason: "removed",
    });
    expect((yield* join(newKey(), last.code)).admission).toEqual(welcome);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("answers the card whose code was used, and tells its thread who joined", () =>
  Effect.gen(function* () {
    const { code, toolCallId } = yield* newJoinCode;

    yield* join(newKey(), code);

    expect(yield* openAsks(main)).toEqual([]);
    expect(yield* answered).toEqual([
      {
        toolCallId,
        answer: "connected",
        connected: { kind: "machine", name: "optiplex" },
        result: "The owner added optiplex, which runs Debian 13 on x64.",
      },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("stops a code from working once its card is dismissed", () =>
  Effect.gen(function* () {
    const { code, toolCallId } = yield* newJoinCode;

    yield* declineAsk(main, toolCallId);

    expect((yield* join(newKey(), code)).admission).toEqual({ type: "refused", reason: "code" });
    expect(yield* machines).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

const askForCode = (toolCallId: string, headers: Record<string, string>) =>
  Effect.gen(function* () {
    const response = yield* HttpClientRequest.post(
      `/threads/main/asks/${toolCallId}/join-code`,
    ).pipe(HttpClientRequest.setHeaders(headers), HttpClient.execute);

    return { status: response.status, body: response.status === 200 ? yield* response.json : null };
  });

it.live("gives a card one code at a time, only to the owner, and only while it's open", () =>
  Effect.gen(function* () {
    const origin = "http://localhost";
    const owner = {
      origin,
      cookie: `__Host-lumkin_session=${yield* newSession(yield* operatorId)}`,
    };

    yield* showCard("card");

    expect((yield* askForCode("card", { origin })).status).toBe(401);
    expect((yield* askForCode("elsewhere", owner)).status).toBe(404);

    const first = yield* askForCode("card", owner);
    expect(first).toMatchObject({
      status: 200,
      body: { code: expect.stringMatching(/^\w{4}-\w{4}-\w{4}$/), expiresAt: 600_000 },
    });
    expect(yield* askForCode("card", owner)).toEqual(first);

    yield* TestClock.adjust("10 minutes");
    const next = yield* askForCode("card", owner);
    expect(next).toMatchObject({ status: 200, body: { expiresAt: 1_200_000 } });
    expect(next).not.toEqual(first);

    yield* acceptAsk(main, "card", "");
    expect((yield* askForCode("card", owner)).status).toBe(404);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("knows a machine by its key, and keeps what it last said about itself", () =>
  Effect.gen(function* () {
    const key = newKey();
    yield* join(key, (yield* newJoinCode).code);

    const upgraded = { ...facts, osVersion: "Debian 14" };
    expect((yield* greet(key, { facts: upgraded })).admission).toEqual({
      type: "welcome",
      name: "optiplex",
    });
    expect(yield* machines).toMatchObject([{ name: "optiplex", osVersion: "Debian 14" }]);

    expect((yield* greet(newKey())).admission).toEqual({ type: "refused", reason: "unknown" });
    expect((yield* greet(key, {}, "https://elsewhere.example.com")).admission).toEqual({
      type: "refused",
      reason: "signature",
    });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("doesn't take another challenge's answer", () =>
  Effect.gen(function* () {
    const { receive, send } = yield* open;
    yield* receive;
    const old = answer(newKey(), "http://localhost", randomBytes(32).toString("base64url"));
    yield* send({ type: "hello", ...old, facts });

    expect(yield* receive).toEqual({ type: "refused", reason: "signature" });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("tells a machine on another release which one to get, and leaves its code usable", () =>
  Effect.gen(function* () {
    const key = newKey();
    const { code } = yield* newJoinCode;
    const old = { ...facts, version: "0.0.1" };

    expect((yield* join(key, code, old)).admission).toEqual({ type: "update", version });
    expect(yield* machines).toEqual([]);
    expect((yield* join(key, code)).admission).toMatchObject({ type: "welcome" });
    expect((yield* greet(key, { facts: old })).admission).toEqual({ type: "update", version });
    expect(yield* machines).toMatchObject([{ version: "0.0.1" }]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("keeps only a machine's newest connection", () =>
  Effect.gen(function* () {
    const key = newKey();
    const before = yield* join(key, (yield* newJoinCode).code);
    yield* Effect.forkScoped(before.answering);
    const after = yield* greet(key);

    expect(after.admission).toMatchObject({ type: "welcome" });
    expect(yield* before.told).toBe("replaced");
    expect(yield* Effect.flip(before.gone)).toMatchObject({ _tag: "Dropped" });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("hears what Lumkin says right after the welcome, however late it listens", () =>
  Effect.gen(function* () {
    const key = newKey();
    const first = yield* join(key, (yield* newJoinCode).code);
    yield* Effect.forkScoped(first.answering);
    const late = yield* open;
    yield* sayHello(late, key, {}, "http://localhost");
    expect(yield* first.told).toBe("replaced");
    yield* greet(key);
    yield* Effect.promise(() => setTimeout(100));

    expect(yield* late.receive).toMatchObject({ type: "welcome" });
    const { answering, told } = yield* hearing(late);
    yield* Effect.forkScoped(answering);

    expect(yield* told).toBe("replaced");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

const shown = <E, R>(ran: Effect.Effect<typeof Content.Type, E, R>) =>
  Effect.map(ran, (content) =>
    content.map((part) => (part.type === "text" ? part.text : "")).join(),
  );

const context = { threadId: main, callId: "call" };
const list = shown(listMachines.run({}, context));
const listed = (said: string) =>
  Effect.gen(function* () {
    while (!(yield* list).includes(said)) {
      yield* Effect.promise(() => setTimeout(5));
    }
  });

it.live("lists each machine, whether it's online, and which are out of date", () =>
  Effect.gen(function* () {
    expect(yield* list).toBe("The owner hasn't added any machines.");

    const old = newKey();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* join(old, (yield* newJoinCode).code);
        yield* TestClock.adjust("1 hour");
      }),
    );
    yield* greet(old, { facts: { ...facts, version: "0.0.1" } });
    yield* greet(newKey());
    const { code } = yield* newJoinCode;
    const { answering } = yield* join(newKey(), code, {
      ...facts,
      os: "macos",
      osVersion: "27.2.1",
      arch: "arm64",
    });
    yield* Effect.forkScoped(answering);

    const [first, second] = yield* machines;
    yield* listed("can't run sandboxes");

    expect((yield* list).split("\n")).toEqual([
      `${first?.id}: optiplex, offline, last seen 1970-01-01T01:00:00.000Z, Debian 13 on x64, Lumkin 0.0.1, which can't connect to this one, ${version}`,
      expect.stringMatching(
        new RegExp(
          `^${second?.id}: optiplex 2, online, macOS 27.2.1 on arm64, Lumkin ${version.replaceAll(".", "\\.")}, can't run sandboxes, because there's none for its kind of computer, [\\d.]+ GB of [\\d.]+ GB memory free, load [\\d.]+ on \\d+ processors, [\\d.]+ GB disk free$`,
        ),
      ),
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("says which sandboxes a machine runs, and which snapshots it has", () =>
  Effect.gen(function* () {
    yield* machine("attic");
    yield* machine("cellar", { setup: setupWith([imageOf({ type: "no-room" })]) });
    yield* machine("shed", { setup: setupWith([imageOf(ready)], "virtualization") });
    yield* machine("studio", {
      setup: setupWith([imageOf(ready), imageOf({ type: "failed", because: "No internet." })]),
    });
    const [attic, cellar, shed, studio] = (yield* list).split("\n");

    expect(attic).toContain(", runs Linux sandboxes, has lumkin-base ready, ");
    expect(cellar).toContain(", runs Linux sandboxes, can't prepare lumkin-base, because its disk");
    expect(shed).toContain(", can't run sandboxes, because it has no /dev/kvm");
    expect(shed).not.toContain("lumkin-base");
    expect(studio).toMatch(
      /, has lumkin-base ready, last failed to prepare a newer lumkin-base at [\dT:.Z-]+ and keeps trying, because: No internet\., /,
    );
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("remembers how far a machine's setup got, and catches up on what it missed", () =>
  Effect.gen(function* () {
    const key = newKey();
    const { code } = yield* newJoinCode;
    const { smolvm } = yield* downloads;
    const failing = runsHere
      ? "runs Linux sandboxes, last failed to prepare lumkin-base at 1970-01-01T00:00:00.000Z and keeps trying, because: Couldn't download SmolVM. The download answered 503."
      : "/dev/kvm";

    yield* Effect.scoped(
      Effect.gen(function* () {
        const machine = yield* join(key, code);
        const { answering } = yield* hearing(machine, setUpWith(smolvm));

        yield* Effect.forkScoped(answering);
        yield* listed(failing);
      }),
    );
    yield* listed("offline");
    expect(yield* list).toContain(failing);

    const { answering } = yield* hearing(yield* greet(key));
    yield* Effect.forkScoped(answering);
    yield* listed("there's none for its kind of computer");
    expect(yield* list).toContain("online");
    expect(yield* list).not.toContain(failing);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("renames a machine, unless the name is taken or there's no such machine", () =>
  Effect.gen(function* () {
    yield* join(newKey(), (yield* newJoinCode).code);
    yield* join(newKey(), (yield* newJoinCode).code);

    const [first = nothing, second = nothing] = (yield* machines).map(({ id }) => id);

    expect(yield* shown(renameMachine.run({ id: second, name: "attic" }, context))).toBe(
      "optiplex 2 is now called attic.",
    );
    expect(
      yield* Effect.flip(renameMachine.run({ id: first, name: "attic" }, context)),
    ).toMatchObject({
      message: `Machine ${second} is already called attic.`,
    });
    expect(
      yield* Effect.flip(renameMachine.run({ id: "7", name: "cellar" }, context)),
    ).toMatchObject({
      message: `There's no machine 7. The owner's machines: ${second} (attic), ${first} (optiplex).`,
    });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("shares a machine with everyone, but only its owner can change it", () =>
  Effect.gen(function* () {
    const { answering } = yield* join(newKey(), (yield* newJoinCode).code);
    yield* Effect.forkScoped(answering);
    const [{ id } = { id: nothing }] = yield* machines;
    const forBen = yield* asBen;
    const shareWith = (who: "everyone" | "only_owner") =>
      shareMachine.run({ id, with: who }, context);

    expect(yield* forBen(list)).toBe("The owner hasn't added any machines.");
    expect(yield* Effect.flip(forBen(shareWith("everyone")))).toMatchObject({
      message: `There's no machine ${id}. The owner's machines: none.`,
    });
    expect(yield* list).not.toContain("shared");

    expect(yield* shown(shareWith("everyone"))).toBe(
      "Everyone with a Lumkin here can use optiplex now.",
    );
    expect(yield* list).toContain(`${id}: optiplex, online, shared with everyone here, `);
    expect(yield* forBen(list)).toContain(
      `${id}: Ana's optiplex, online, shared with the owner, who can use it but not change it, `,
    );
    for (const change of [
      renameMachine.run({ id, name: "mine" }, context),
      shareWith("only_owner"),
      removeMachine.run({ id }, context),
    ]) {
      expect(yield* Effect.flip(forBen(change))).toMatchObject({
        message:
          "Ana's optiplex is shared with the owner. Only the person who added it can change it.",
      });
    }

    yield* forBen(Effect.all([rename(id, "mine"), share(id, false), remove(id)]));
    yield* Effect.repeat(passing, { times: 10 });
    expect(yield* list).toContain("optiplex, online, shared with everyone here, ");

    expect(yield* shown(shareWith("only_owner"))).toBe(
      "Only the owner can use optiplex now. What others already have open there can still finish.",
    );
    expect(yield* forBen(list)).toBe("The owner hasn't added any machines.");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("removes a machine once the owner confirms, tells it, and never lets its key back", () =>
  Effect.gen(function* () {
    const key = newKey();
    const { answering, told } = yield* join(key, (yield* newJoinCode).code);
    yield* Effect.forkScoped(answering);
    const [{ id } = { id: nothing }] = yield* machines;
    const asked = yield* Effect.flip(removeMachine.run({ id }, context));

    expect(asked).toMatchObject({
      asking: { kind: "disconnect", from: { kind: "machine", id, name: "optiplex" } },
    });
    expect(yield* list).toContain("optiplex, online");

    if (asked._tag === "AskOwner") {
      yield* openAsk(main, "remove", asked.asking);
    }
    expect(yield* disconnect(main, "remove")).toBe(true);

    expect(yield* told).toBe("removed");
    expect((yield* greet(key)).admission).toEqual({ type: "refused", reason: "removed" });
    expect(yield* list).toBe("The owner hasn't added any machines.");
    expect((yield* join(newKey(), (yield* newJoinCode).code)).admission).toEqual({
      type: "welcome",
      name: "optiplex",
    });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("pings a machine, and lets go of one that stops answering", () =>
  Effect.gen(function* () {
    const { answering, calls } = yield* join(newKey(), (yield* newJoinCode).code);

    yield* Effect.raceFirst(answering, Effect.repeat(passing, { times: 100 }));
    yield* isOnline(true);
    const joined = yield* machines;

    const { pull } = yield* calls.reader;
    yield* Effect.raceFirst(Effect.ignore(Effect.forever(pull)), Effect.forever(passing));
    const left = yield* machines;

    expect(yield* list).toContain("optiplex, offline");
    expect(joined[0]?.lastSeenAt).toBe(0);
    expect(left[0]?.lastSeenAt).toBeGreaterThanOrEqual(130_000);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

const serverOn = (port: number, url: string) =>
  ServerForOne.pipe(
    Layer.provideMerge(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1" })),
    Layer.provideMerge(
      Layer.mergeAll(
        inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer), url),
        inProcess,
        toListeners,
        toWorkers,
        JoinCodes.layerMemory,
      ),
    ),
  );

it.live("joins with the command, and keeps a key only its user can read", () =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const url = `http://localhost:${port}`;

    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const { code } = yield* newJoinCode;
      const joining = yield* runUntil(["node", "join", url, code], { HOME: home });

      yield* joining.says(`Joined ${url} as `);
      expect(yield* joining.ended).toBe(0);

      const file = identityFile(home);
      const { address, privateKey } = yield* Effect.flatMap(
        fs.readFileString(file),
        Schema.decodeEffect(IdentityFile),
      );
      expect(address).toBe(url);
      expect((yield* fs.stat(file)).mode & 0o777).toBe(0o600);
      expect(answer(privateKey, url, "").publicKey).toHaveLength(43);
      expect(yield* machines).toMatchObject([
        { os: process.platform === "darwin" ? "macos" : "linux", arch: process.arch, version },
      ]);
    }).pipe(Effect.provide(serverOn(port, url)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("can run the join command again wherever it stopped", () =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const url = `http://localhost:${port}`;

    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const file = identityFile(home);
      const { code } = yield* newJoinCode;
      const joining = (code: string) => run(["node", "join", url, code], { HOME: home });

      expect(yield* joining("AAAA-AAAA-AAAA")).toMatchObject({ code: 1 });
      expect(yield* fs.readDirectory(dirname(file))).toEqual([]);

      expect(yield* joining(code)).toMatchObject({ code: 0 });
      const identity = yield* fs.readFileString(file);

      yield* fs.rename(file, `${file}.joining`);
      expect(yield* joining(code)).toMatchObject({ code: 0 });
      expect(yield* joining(code)).toMatchObject({ code: 0 });
      expect(yield* fs.readFileString(file)).toBe(identity);
      expect(yield* fs.readDirectory(dirname(file))).toEqual([basename(file)]);

      const [{ id } = { id: nothing }, ...others] = yield* machines;
      expect(others).toEqual([]);

      yield* remove(id);
      expect(yield* joining((yield* newJoinCode).code)).toMatchObject({ code: 0 });
      expect(yield* fs.readFileString(file)).not.toBe(identity);
      expect(yield* allMachines()).toHaveLength(1);
    }).pipe(Effect.provide(serverOn(port, url)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const fromSource = `#!/bin/sh
exec "${process.execPath}" "${fileURLToPath(new URL("../../src/cli/main.ts", import.meta.url))}" "$@"
`;

const releasesWith = (sums: string) =>
  HttpRouter.serve(
    HttpRouter.add(
      "GET",
      "/download/:version/:file",
      Effect.map(HttpRouter.params, ({ file = "" }) =>
        HttpServerResponse.text(file === "SHA256SUMS" ? sums : fromSource),
      ),
    ),
    { disableLogger: true },
  );

const sumsOf = (contents: string) =>
  builds
    .map(({ file }) => `${createHash("sha256").update(contents).digest("hex")}  ${file}\n`)
    .join("");

const isOnline = (expected: boolean) =>
  Effect.gen(function* () {
    const online = yield* Effect.flatMap(Online, ({ ids }) => ids);

    if (online.size > 0 !== expected) {
      return yield* Effect.fail(`Still ${expected ? "offline" : "online"}`);
    }
  }).pipe(Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }));

const lingeringAsBefore = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const lingers = yield* fs.exists(`/var/lib/systemd/linger/${userInfo().username}`);

  if (process.platform === "linux" && !lingers) {
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => spawnSync("loginctl", ["disable-linger", "--no-ask-password"])),
    );
  }
});

const installing = (sums: string) =>
  Effect.gen(function* () {
    const [port, releasesPort] = [yield* freePort, yield* freePort];
    const url = `http://localhost:${port}`;

    yield* Layer.build(
      releasesWith(sums).pipe(
        Layer.provide(
          NodeHttpServer.layer(createServer, { port: releasesPort, host: "127.0.0.1" }),
        ),
      ),
    );
    const fs = yield* FileSystem.FileSystem;
    const home = yield* homeWithoutSandboxes;
    const server = yield* Layer.build(
      serverOn(port, url).pipe(
        Layer.provide(
          Layer.succeed(Releases, {
            address: `http://127.0.0.1:${releasesPort}`,
            signedBy: () => "",
          }),
        ),
      ),
    );
    const { code } = yield* Effect.provideContext(newJoinCode, server);
    yield* lingeringAsBefore;
    yield* Effect.addFinalizer(() => run(["node", "uninstall"], { HOME: home }));
    const installing = yield* runShell(`curl -fsSL ${url}/join | sh -s ${code}`, { HOME: home });

    const again = runShell(`curl -fsSL ${url}/join | sh -s ${code}`, { HOME: home });

    return { fs, home, installing, again, server, url };
  });

it("has an install script ShellCheck finds nothing wrong with", () => {
  const { status, stdout } = spawnSync("shellcheck", ["--severity=style", "-"], {
    input: script("https://example.com/v1", "https://lumkin.example.com"),
    encoding: "utf8",
  });

  expect({ status, stdout }).toEqual({ status: 0, stdout: "" });
});

it.live(
  "installs Lumkin, joins and stays connected in the background with the card's one command",
  () =>
    Effect.gen(function* () {
      const {
        fs,
        home,
        installing: script,
        again,
        server,
        url,
      } = yield* installing(sumsOf(fromSource));

      yield* script.says(`Downloading Lumkin ${version}`);
      yield* script.says(`Joined ${url} as `);
      yield* script.says(`This machine now connects to ${url} in the background`);
      expect(yield* script.ended).toBe(0);
      yield* Effect.provideContext(isOnline(true), server);
      expect(yield* fs.readFileString(`${home}/.local/bin/lumkin`)).toBe(fromSource);
      const file = `${home}/.local/bin/lumkin`;
      yield* fs.writeFileString(file, fromSource.slice(0, 20));
      const second = yield* again;
      expect(yield* second.ended).toBe(0);
      expect(yield* fs.readFileString(file)).toBe(fromSource);
      yield* Effect.provideContext(isOnline(true), server);
      expect(yield* Effect.provideContext(machines, server)).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("stops connecting in the background when told to, and once it's removed", () =>
  Effect.gen(function* () {
    const { fs, home, installing: script, server } = yield* installing(sumsOf(fromSource));
    const services = Effect.map(fs.readDirectory(home, { recursive: true }), (files) =>
      files.filter((file) => /lumkin-node.*\.(plist|service)$/.test(file)),
    );

    expect(yield* script.ended).toBe(0);
    yield* Effect.provideContext(isOnline(true), server);
    expect(yield* services).toHaveLength(1);

    expect(yield* run(["node", "uninstall"], { HOME: home })).toMatchObject({ code: 0 });
    yield* Effect.provideContext(isOnline(false), server);
    expect(yield* services).toHaveLength(0);

    expect(yield* run(["node", "install"], { HOME: home })).toMatchObject({ code: 0 });
    yield* Effect.provideContext(isOnline(true), server);
    const [machine] = yield* Effect.provideContext(allMachines(), server);
    yield* Effect.provideContext(remove(machine?.id ?? ""), server);
    yield* Effect.provideContext(isOnline(false), server);
    yield* services.pipe(
      Effect.filterOrFail((files) => files.length === 0),
      Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }),
    );
    yield* fs.exists(identityFile(home)).pipe(
      Effect.filterOrFail((exists) => !exists),
      Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }),
    );
    expect(yield* fs.exists(sandboxFolderIn(home))).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("installs nothing when the download doesn't match its checksum", () =>
  Effect.gen(function* () {
    const { fs, home, installing: script, server } = yield* installing(sumsOf("something else"));

    yield* script.says("doesn't match its checksum");
    expect(yield* script.ended).toBe(1);
    expect(yield* fs.exists(`${home}/.local/bin/lumkin`)).toBe(false);
    expect(yield* Effect.provideContext(machines, server)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
