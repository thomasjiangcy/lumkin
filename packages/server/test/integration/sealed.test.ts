import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer, type ListenOptions, type Server } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Clock, Effect, Exit, Layer, Option, Scope, Stream, SubscriptionRef } from "effect";
import { TestClock } from "effect/testing";

import type { Content } from "@lumkin/api/content.ts";
import { downloader, type Wanted } from "#downloads.ts";
import { Egress } from "#egress/egress.ts";
import { Workspaces } from "#environment/workspaces.ts";
import type { Command } from "#programs.ts";
import { debian, debianVersion } from "#sealed/debian.ts";
import { gvisor, gvisorVersion, runscIn } from "#sealed/gvisor.ts";
import { passtIn } from "#sealed/passt.ts";
import { sealed, type Shared } from "#sealed/sealed.ts";
import { checkCanSeal, env, SealedSystem, systemOf } from "#sealed/system.ts";
import type { ImageState } from "#snapshots/image.ts";
import { SealedWorkspaces } from "#sealed/workspaces.ts";
import { lumkinWorkspace } from "#snapshots/image.ts";
import { RecordImages } from "#snapshots/images.ts";
import { SnapshotPackages } from "#snapshots/packages.ts";
import { changeSnapshot, listSnapshots } from "#tools/snapshots.ts";
import { downloads } from "./sandbox-setup.ts";
import { main } from "./new-database.ts";
import { ServedLumkin } from "./one-person.ts";

const packages = ["jq", "libatomic1"];
const kept = join(tmpdir(), "lumkin-sealed-tests");

const fetched = Effect.fnUntraced(function* (what: string, version: string, file: Wanted) {
  const { finished, folder } = yield* downloader(what, version, [file], join(kept, what));

  expect(yield* finished("test")).toEqual({ _tag: "Ready" });

  return folder;
}, Effect.scoped);

const pieces = Effect.runSync(
  Effect.cached(
    Effect.gen(function* () {
      if (gvisor === undefined || debian === undefined) {
        return yield* Effect.die(new Error("Nothing can be sealed on this system"));
      }
      const programs = yield* fetched("gVisor", gvisorVersion, gvisor);
      const system = yield* fetched("Debian", debianVersion, debian);

      return {
        programs: {
          runsc: runscIn(programs),
          ...(yield* Effect.promise(() => passtIn(kept))),
        },
        gvisorFolder: join(kept, "gVisor"),
        root: join(system, debian.name),
      };
    }),
  ),
);

const home = Effect.acquireRelease(
  Effect.promise(async () => {
    const folder = await mkdtemp(join(tmpdir(), "sealed-"));
    const workspace = join(folder, "people/someone/workspace");

    await mkdir(workspace, { recursive: true });
    await writeFile(join(folder, "secret.key"), "a secret");

    return { folder, workspace };
  }),
  ({ folder }) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
);

type Home = Effect.Success<typeof home>;

const commandIn = Effect.fnUntraced(function* (
  { folder, workspace }: Home,
  script: string,
  shared: ReadonlyArray<Shared> = [],
) {
  const { programs, root } = yield* pieces;

  return yield* sealed(
    programs,
    join(folder, "running"),
    {
      root,
      within: folder,
      shared: [{ folder: workspace, as: relative(folder, workspace), writes: true }, ...shared],
      cwd: workspace,
      env,
    },
    ["/bin/sh", "-c", script],
  );
});

const opened = ([file, ...args]: Command) =>
  spawn(file, args, { env: { PATH: process.env["PATH"] } });

const start = (home: Home, script: string, shared?: ReadonlyArray<Shared>) =>
  Effect.map(commandIn(home, script, shared), opened);

const said = async (program: ChildProcess) => {
  const ended = new Promise((resolve) => program.once("close", resolve));
  const words = Promise.all(
    [program.stdout, program.stderr].map(async (stream) => (stream === null ? "" : text(stream))),
  );

  return { code: await ended, said: (await words).join("").trim() };
};

const inside = (home: Home, script: string, shared?: ReadonlyArray<Shared>) =>
  Effect.scoped(
    Effect.flatMap(start(home, script, shared), (program) => Effect.promise(() => said(program))),
  );

const statesOf = ({ images }: typeof SealedSystem.Service) =>
  Effect.map(Stream.runHead(images), (all) => Option.getOrThrow(all).map(({ state }) => state));

const hasJq = Effect.fnUntraced(function* ({ seal }: typeof SealedSystem.Service, folder: string) {
  const [file, ...args] = yield* seal({ within: folder, shared: [], cwd: "/", env }, [
    "/bin/sh",
    "-c",
    "command -v jq || echo no",
  ]);

  return (yield* Effect.promise(() => said(spawn(file, args)))).said !== "no";
}, Effect.scoped);

const isReady = (states: ReadonlyArray<ImageState>) => states.some(({ type }) => type === "ready");

const until = Effect.fnUntraced(function* (done: Effect.Effect<boolean>) {
  while (!(yield* done)) {
    yield* Effect.promise(() => setTimeout(20));
  }
});

const outside = (script: string) =>
  Effect.promise(() => said(spawn("/bin/sh", ["-c", script], { stdio: "pipe" })));

const answering = (at: ListenOptions) =>
  Effect.acquireRelease(
    Effect.callback<Server>((resume) => {
      const server = createServer((socket) => socket.on("error", () => {}).end("reached"));

      server.listen(at, () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.sync(() => server.close()),
  );

const portOf = (server: Server) => {
  const address = server.address();

  return typeof address === "object" && address !== null ? address.port : 0;
};

const asking = (kind: "INET" | "UNIX", to: string) =>
  `perl -MIO::Socket::${kind} -e '$s = IO::Socket::${kind}->new(${to}) or print("no way there\n"), exit; print <$s>, "\n"'`;

const askingAt = (address: string, port: number) =>
  asking("INET", `PeerAddr => "${address}", PeerPort => ${port}, Timeout => 3`);

const addresses = () =>
  Object.values(networkInterfaces())
    .flatMap((found) => found ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map(({ address }) => address);

const onLinux = () => {
  it.live("runs in the folder it's given, as its own root, with only the settings it's given", () =>
    Effect.gen(function* () {
      const at = yield* home;

      yield* Effect.promise(() => writeFile(join(at.workspace, "plan.txt"), "Buy milk."));
      expect(
        yield* inside(at, "cat plan.txt; echo; pwd; id -un; env | sort; echo done > made.txt"),
      ).toEqual({
        code: 0,
        said: [
          "Buy milk.",
          at.workspace,
          "root",
          "HOME=/root",
          "LANG=C.UTF-8",
          `PATH=${env.PATH}`,
          `PWD=${at.workspace}`,
        ].join("\n"),
      });
      const made = join(at.workspace, "made.txt");

      expect(yield* Effect.promise(() => readFile(made, "utf8"))).toBe("done\n");
      expect((yield* Effect.promise(() => stat(made))).uid).toBe(process.getuid?.());
      expect(yield* inside(at, "exit 7")).toMatchObject({ code: 7 });
    }).pipe(Effect.scoped),
  );

  it.live("opens where no program can gain privileges", () =>
    Effect.gen(function* () {
      const command = yield* commandIn(yield* home, "id -un");
      const program = opened(["setpriv", "--no-new-privs", ...command]);

      expect(yield* Effect.promise(() => said(program))).toEqual({ code: 0, said: "root" });
    }).pipe(Effect.scoped),
  );

  it.live("finds nothing of the server's files, not even through a link", () =>
    Effect.gen(function* () {
      const at = yield* home;
      const secret = join(at.folder, "secret.key");
      const link = join(at.workspace, "link");

      yield* Effect.promise(() => symlink(secret, link));
      const reading = `cat ${secret} ${link}; ls ${at.folder} /proc/1/root${at.folder}`;

      expect((yield* outside(reading.split(";")[0] ?? "")).said).toBe("a secreta secret");
      const { said } = yield* inside(at, reading);

      expect(said).not.toContain("a secret");
      expect(said).not.toContain("secret.key\n");
      expect(said).toContain("people");
    }).pipe(Effect.scoped),
  );

  it.live("leaves its system as it was, and what's only for reading too", () =>
    Effect.gen(function* () {
      const at = yield* home;
      const skills = join(at.folder, "skills");
      const { root } = yield* pieces;

      yield* Effect.promise(async () => {
        await mkdir(skills);
        await writeFile(join(skills, "one.md"), "one");
      });
      const { said } = yield* inside(
        at,
        `echo changed > /etc/hostname && cat /etc/hostname; cat ${skills}/one.md; echo two > ${skills}/one.md; mkdir ${at.folder}/new`,
        [{ folder: skills, as: "skills", writes: false }],
      );

      expect(said).toContain("changed\none");
      expect(said).toContain(`cannot create ${skills}/one.md: Read-only file system`);
      expect(said).toContain(`${at.folder}/new’: Read-only file system`);
      expect(yield* Effect.promise(() => readdir(join(root, at.folder)))).toEqual([]);
      expect(yield* Effect.promise(() => readFile(join(skills, "one.md"), "utf8"))).toBe("one");
      expect(yield* Effect.promise(() => readFile(join(root, "etc/hostname"), "utf8"))).not.toBe(
        "changed\n",
      );
      expect(yield* Effect.promise(() => readdir(join(at.folder, "running")))).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.live("can't make a device, mount anything, or see the server's programs", () =>
    Effect.gen(function* () {
      const { said } = yield* inside(
        yield* home,
        "mknod /tmp/cuse c 10 203; mount -t tmpfs none /mnt; ls /dev/cuse /dev/kvm; cat /proc/*/cmdline | tr '\\0' ' '",
      );

      expect(said).toContain("mknod: /tmp/cuse: Operation not permitted");
      expect(said).toContain("mount: /mnt: permission denied");
      expect(said).toContain("cannot access '/dev/cuse'");
      expect(said).toContain("cannot access '/dev/kvm'");
      expect(said).not.toMatch(/node|runsc|pasta/);
    }).pipe(Effect.scoped),
  );

  it.live("reaches the internet, but not the server or the network it's on", () =>
    Effect.gen(function* () {
      const at = yield* home;
      const socket = join(at.workspace, "server.sock");
      const port = portOf(yield* answering({ port: 0, host: "0.0.0.0" }));

      yield* answering({ path: socket });
      const [own = ""] = addresses();
      const toServer = askingAt(own, port);
      const toSocket = asking("UNIX", `Peer => "${socket}"`);

      expect((yield* outside(toServer)).said).toBe("reached");
      expect((yield* outside(toSocket)).said).toBe("reached");

      const nowhere = [
        toServer,
        toSocket,
        ...["127.0.0.1", "10.77.0.1", "10.77.0.2", "10.0.2.2"].map((to) => askingAt(to, port)),
        askingAt("169.254.169.254", 80),
      ];
      const { said } = yield* inside(
        at,
        [
          ...nowhere.map((ask) => `${ask} &`),
          "wait",
          askingAt("deb.debian.org", 80).replace("print <$s>", 'print "internet"'),
        ].join("\n"),
      );

      expect(said.split("\n")).toEqual([...nowhere.map(() => "no way there"), "internet"]);
    }).pipe(Effect.scoped),
  );

  it.live("always ends with the command's own exit code", () =>
    Effect.gen(function* () {
      const at = yield* home;
      const ended = yield* Effect.forEach(Array.from({ length: 250 }), () => inside(at, "exit 7"), {
        concurrency: 2,
      });

      expect(new Set(ended.map(({ code }) => code))).toEqual(new Set([7]));
    }).pipe(Effect.scoped),
  );

  it.live("ends with everything it started, however it's stopped", () =>
    Effect.gen(function* () {
      const at = yield* home;
      const beats = join(at.workspace, "beats");
      const left = outside(`pgrep -f '${basename(at.folder)}/[r]unning'`);
      const size = Effect.promise(() =>
        stat(beats).then(
          ({ size }) => size,
          () => 0,
        ),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const program = yield* start(
            at,
            "trap '' TERM HUP INT; (while :; do date >> beats; sleep 0.02; done) & wait",
          );

          while ((yield* size) === 0) {
            yield* Effect.promise(() => setTimeout(20));
          }
          expect((yield* left).said).not.toBe("");
          program.kill("SIGKILL");
          yield* Effect.promise(() => said(program));
        }),
      );
      const before = yield* size;

      yield* Effect.promise(() => setTimeout(300));
      expect(yield* size).toBe(before);
      expect((yield* left).said).toBe("");
    }).pipe(Effect.scoped),
  );

  it.live("builds a new system once a week, and keeps the old one for as long as it's used", () =>
    Effect.gen(function* () {
      const { folder, workspace } = yield* home;
      const systems = join(folder, "systems");
      const { gvisorFolder } = yield* pieces;
      const old = systemOf(packages, yield* Clock.currentTimeMillis);
      const has = Effect.promise(() => readdir(systems));

      yield* Effect.promise(async () => {
        await mkdir(join(systems, old), { recursive: true });
        await mkdir(join(systems, "from-an-older-lumkin"));
        await mkdir(join(folder, "building/left"), { recursive: true });
        await symlink(gvisorFolder, join(folder, "gvisor"));
      });
      yield* Effect.gen(function* () {
        const service = yield* SealedSystem;
        const { seal, keepReady } = service;
        const states = statesOf(service);
        const using = yield* Scope.make();
        const sealing = seal(
          {
            within: folder,
            shared: [{ folder: workspace, as: "work", writes: true }],
            cwd: join(folder, "work"),
            env,
          },
          ["/bin/bash", "-c", "jq -n 1; test ! -e /lumkin"],
        );

        expect(yield* Effect.flip(Effect.scoped(sealing))).toMatchObject({ _tag: "NotSealed" });
        yield* keepReady;
        expect(yield* states).toMatchObject([{ type: "ready" }]);
        yield* until(Effect.map(has, (all) => all.length === 1));
        expect(yield* has).toEqual([old]);
        yield* Scope.provide(sealing, using);

        yield* TestClock.adjust("8 days");
        yield* until(Effect.map(has, (all) => all.length === 2));
        expect(yield* has).toContain(old);
        yield* Scope.close(using, Exit.void);
        const [system = ""] = yield* has;

        expect(system).not.toBe(old);
        expect(yield* has).toEqual([system]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const [file, ...args] = yield* sealing;

            expect(yield* Effect.promise(() => said(spawn(file, args)))).toEqual({
              code: 0,
              said: "1",
            });
          }),
        );
        expect(yield* states).toEqual([
          { type: "ready", builtAt: Number(system.split("-").at(-1)), size: expect.any(Number) },
        ]);
        yield* until(Effect.promise(async () => !(await readdir(folder)).includes("building")));
      }).pipe(Effect.provide(SealedSystem.layerFrom(folder, { gvisor, debian, packages })));
    }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, TestClock.layer()])),
  );

  it.live("keeps the system it has until a new one is built that Lumkin can start in", () =>
    Effect.gen(function* () {
      const { folder } = yield* home;
      const { gvisorFolder, root } = yield* pieces;
      const old = systemOf(["libatomic1"], yield* Clock.currentTimeMillis);
      const has = Effect.promise(() => readdir(join(folder, "systems")));
      const isBuilding = Effect.promise(async () => (await readdir(folder)).includes("building"));
      const wanting = <A, E>(
        packages: ReadonlyArray<string>,
        then: (system: typeof SealedSystem.Service) => Effect.Effect<A, E>,
      ) =>
        Effect.gen(function* () {
          const system = yield* SealedSystem;

          yield* system.keepReady;
          yield* until(Effect.map(statesOf(system), isReady));

          return yield* then(system);
        }).pipe(Effect.provide(SealedSystem.layerFrom(folder, { gvisor, debian, packages })));

      yield* Effect.promise(async () => {
        await mkdir(join(folder, "systems"));
        await symlink(root, join(folder, "systems", old));
        await symlink(gvisorFolder, join(folder, "gvisor"));
      });

      yield* wanting(["jq"], (system) =>
        Effect.gen(function* () {
          expect(yield* hasJq(system, folder)).toBe(false);
          yield* until(isBuilding);
          yield* until(Effect.map(isBuilding, (building) => !building));
          expect(yield* statesOf(system)).toMatchObject([
            { type: "ready" },
            { type: "failed", because: expect.stringContaining("Lumkin can't start") },
          ]);
          expect(yield* hasJq(system, folder)).toBe(false);
          expect(yield* has).toEqual([old]);
        }),
      );
      yield* wanting(packages, (system) =>
        Effect.gen(function* () {
          expect(yield* hasJq(system, folder)).toBe(false);
          yield* until(Effect.map(has, (all) => !all.includes(old)));
          expect(yield* hasJq(system, folder)).toBe(true);
          expect(yield* has).toHaveLength(1);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live(
    "starts without an added package it can't install, and builds again once that changes",
    () =>
      Effect.gen(function* () {
        const { folder } = yield* home;
        const { gvisorFolder } = yield* pieces;
        const added = yield* SubscriptionRef.make<ReadonlyArray<string>>(["no-such-package"]);
        const extras = { now: SubscriptionRef.get(added), changes: SubscriptionRef.changes(added) };

        yield* Effect.promise(() => symlink(gvisorFolder, join(folder, "gvisor")));
        yield* Effect.gen(function* () {
          const system = yield* SealedSystem;
          const states = statesOf(system);

          yield* system.keepReady;
          yield* until(Effect.map(states, (all) => all[1]?.type === "failed"));
          expect(yield* states).toMatchObject([
            { type: "ready" },
            { type: "failed", because: expect.stringContaining("no-such-package") },
          ]);
          expect(yield* hasJq(system, folder)).toBe(false);

          yield* SubscriptionRef.set(added, []);
          yield* until(Effect.map(states, (all) => all.length === 1));
          expect(yield* states).toMatchObject([{ type: "ready" }]);

          yield* SubscriptionRef.set(added, ["jq"]);
          yield* until(Effect.map(states, (all) => all[1]?.type === "building"));
          yield* until(Effect.map(states, (all) => all[1]?.type !== "building"));
          expect(yield* states).toMatchObject([{ type: "ready" }]);
          expect(yield* hasJq(system, folder)).toBe(true);
        }).pipe(
          Effect.provide(
            SealedSystem.layerFrom(folder, { gvisor, debian, packages: ["libatomic1"], extras }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("adds a program when asked, says what went wrong otherwise, and takes it out again", () =>
    Effect.gen(function* () {
      const { folder } = yield* home;
      const { gvisorFolder, root } = yield* pieces;
      const ready = systemOf(["libatomic1"], yield* Clock.currentTimeMillis);
      const { extrasOf } = yield* SnapshotPackages;
      const system = SealedSystem.layerFrom(folder, {
        gvisor,
        debian,
        packages: ["libatomic1"],
        extras: extrasOf(lumkinWorkspace.id),
      });
      const workspaces = Workspaces.layerOverSealed.pipe(
        Layer.provide(SealedWorkspaces.layerIn(folder, join(folder, "temporary"))),
        Layer.provide(Egress.layer),
        Layer.provideMerge(system),
      );
      const context = { threadId: main, callId: "call" };
      const textOf = (content: typeof Content.Type) =>
        content.map((part) => (part.type === "text" ? part.text : "")).join();
      const list = Effect.map(listSnapshots.run({}, context), textOf);
      const change = (args: typeof changeSnapshot.parameters.Type) =>
        changeSnapshot.run(args, context).pipe(
          Effect.map(textOf),
          Effect.catchTag("ToolFailed", ({ message }) => Effect.succeed(message)),
        );

      yield* Effect.promise(async () => {
        await mkdir(join(folder, "systems"));
        await symlink(root, join(folder, "systems", ready));
        await symlink(gvisorFolder, join(folder, "gvisor"));
      });
      yield* Effect.gen(function* () {
        const system = yield* SealedSystem;

        yield* Effect.repeat(Effect.delay(list, "20 millis"), {
          until: (said) => said.includes("Built "),
        });
        expect(yield* list).toContain("Comes with: libatomic1.\nAdded: nothing.");

        expect(yield* change({ add: ["jq", "no-such-package"] })).toMatch(
          /^Nothing was changed, because trying it failed: .*Unable to locate package no-such-package/s,
        );
        expect(yield* change({ remove: ["jq"] })).toContain("Added are: none.");
        expect(yield* change({ remove: ["libatomic1"] })).toContain("can't be taken out");
        expect(yield* change({ add: ["libatomic1"] })).toContain("Nothing to change");

        expect(yield* change({ add: ["jq"] })).toMatch(/^Changed, and the new snapshot is ready/);
        expect(yield* hasJq(system, folder)).toBe(true);
        expect(yield* list).toMatch(/Added: jq \(by .+, .+\)\./);

        expect(yield* change({ remove: ["jq"] })).toMatch(
          /^Changed, and the new snapshot is ready/,
        );
        expect(yield* hasJq(system, folder)).toBe(false);
      }).pipe(Effect.provide(RecordImages.pipe(Layer.provideMerge(workspaces))));
    }).pipe(Effect.scoped, Effect.provide([ServedLumkin, NodeServices.layer])),
  );

  it.live("refuses a system that takes too much room, and says how much", () =>
    Effect.gen(function* () {
      const { folder } = yield* home;
      const { gvisorFolder } = yield* pieces;

      yield* Effect.promise(() => symlink(gvisorFolder, join(folder, "gvisor")));
      yield* Effect.gen(function* () {
        const system = yield* SealedSystem;

        yield* system.keepReady;
        yield* until(Effect.map(statesOf(system), ([state]) => state?.type === "failed"));
        expect(yield* statesOf(system)).toMatchObject([
          {
            because: expect.stringMatching(
              /^It would take 0\.\d GB, and the most it can take is 0\.0 GB\.$/,
            ),
          },
        ]);
      }).pipe(
        Effect.provide(
          SealedSystem.layerFrom(folder, {
            gvisor,
            debian,
            packages: ["libatomic1"],
            mostSize: 1000,
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("checks that a sandbox opens, leaving what a running Lumkin uses alone", () =>
    Effect.gen(function* () {
      const { folder } = yield* home;
      const inUse = ["gvisor/older/gvisor/runsc", "passt/older/pasta"];

      for (const path of inUse) {
        yield* Effect.promise(() => mkdir(join(folder, path), { recursive: true }));
      }
      const before = yield* Effect.promise(() => readdir(folder, { recursive: true }));

      yield* checkCanSeal(folder);
      expect(yield* Effect.promise(() => readdir(folder, { recursive: true }))).toEqual(before);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
};

it.live("says why it has no system for commands, and tries again by itself", () =>
  Effect.gen(function* () {
    const { folder } = yield* home;
    const { smolvm, asked } = yield* downloads;

    yield* Effect.gen(function* () {
      const system = yield* SealedSystem;
      const { keepReady } = system;
      const states = statesOf(system);

      yield* keepReady;
      for (const times of [1, 2]) {
        yield* until(
          Effect.map(states, ([state]) => state?.type === "failed" && asked() === times),
        );
        expect(yield* states).toEqual([
          {
            type: "failed",
            because: "Couldn't download gVisor. The download answered 503.",
          },
        ]);
        yield* TestClock.adjust("5 minutes");
      }
    }).pipe(
      Effect.provide(SealedSystem.layerFrom(folder, { gvisor: smolvm, debian: smolvm, packages })),
    );
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, TestClock.layer()])),
);

if (process.platform === "linux") {
  onLinux();
} else {
  it("can only be done on Linux", () => {
    expect(gvisor).toBeUndefined();
    expect(debian).toBeUndefined();
  });
}
