import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer, type ListenOptions, type Server } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { downloader, type Wanted } from "#downloads.ts";
import { debian, debianVersion } from "#sealed/debian.ts";
import { gvisor, gvisorVersion, runscIn } from "#sealed/gvisor.ts";
import { passtIn } from "#sealed/passt.ts";
import { sealed, type Shared } from "#sealed/sealed.ts";

const kept = join(tmpdir(), "lumkin-sealed-tests");
const PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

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

const start = Effect.fnUntraced(function* (
  { folder, workspace }: Home,
  script: string,
  shared: ReadonlyArray<Shared> = [],
) {
  const { programs, root } = yield* pieces;
  const [file, ...args] = yield* sealed(
    programs,
    join(folder, "running"),
    {
      root,
      shared: [{ folder: workspace, at: workspace, writes: true }, ...shared],
      cwd: workspace,
      env: { HOME: "/root", PATH },
    },
    ["/bin/sh", "-c", script],
  );

  return spawn(file, args, { env: { PATH: process.env["PATH"] } });
});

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
          `PATH=${PATH}`,
          `PWD=${at.workspace}`,
        ].join("\n"),
      });
      const made = join(at.workspace, "made.txt");

      expect(yield* Effect.promise(() => readFile(made, "utf8"))).toBe("done\n");
      expect((yield* Effect.promise(() => stat(made))).uid).toBe(process.getuid?.());
      expect(yield* inside(at, "exit 7")).toMatchObject({ code: 7 });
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
        "echo changed > /etc/hostname && cat /etc/hostname; cat /skills/one.md; echo two > /skills/one.md",
        [{ folder: skills, at: "/skills", writes: false }],
      );

      expect(said).toContain("changed\none");
      expect(said).toContain("Read-only file system");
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
};

if (process.platform === "linux") {
  onLinux();
} else {
  it("can only be done on Linux", () => {
    expect(gvisor).toBeUndefined();
    expect(debian).toBeUndefined();
  });
}
