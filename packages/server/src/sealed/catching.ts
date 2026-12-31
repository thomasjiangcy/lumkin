import { spawn } from "node:child_process";
import { readFile, readlink, writeFile } from "node:fs/promises";
import { Server } from "node:net";
import { basename, join } from "node:path";

import { Deferred, Duration, Effect, Schedule, Scope, Stream } from "effect";

import { Egress, type Opened } from "#egress/egress.ts";
import { allCertificates, ownCertificate } from "#egress/trusting.ts";
import { type Command, lumkin, runProgram, Stopped } from "#programs.ts";
import { caughtAt, type Shared } from "./sealed.ts";

const mostConnections = 100;
const betweenLooks = Duration.millis(20);
const startsWithin = Duration.seconds(20);

const hostsFile = (hosts: ReadonlyArray<string>) =>
  ["127.0.0.1 localhost", ...hosts.map((host) => `${caughtAt} ${host}`), ""].join("\n");

const read = (path: string) => readFile(path, "utf8").catch(() => "");

const networkOf = (pid: string) => readlink(`/proc/${pid}/ns/net`).catch(() => undefined);

const insideOf = async (pid: string, outside: string | undefined): Promise<string | undefined> => {
  const children = await read(`/proc/${pid}/task/${pid}/children`);

  for (const child of children.split(" ").filter(Boolean)) {
    const [program = ""] = (await read(`/proc/${child}/cmdline`)).split("\0");
    const found =
      basename(program) === "runsc" && (await networkOf(child)) !== outside
        ? child
        : await insideOf(child, outside);

    if (found !== undefined) {
      return found;
    }
  }

  return undefined;
};

const processInside = Effect.fnUntraced(function* (pid: number) {
  const look = Effect.promise(async () => insideOf(String(pid), await networkOf("self")));

  return yield* look.pipe(
    Effect.repeat({
      until: (found) => found !== undefined,
      schedule: Schedule.spaced(betweenLooks),
    }),
    Effect.timeoutOrElse({
      duration: startsWithin,
      orElse: () => new Stopped({ message: "The sandbox's network didn't open in time." }),
    }),
  );
});

const listenIn = Effect.fn("sealed.listenIn")(function* (pid: number, take: Opened["take"]) {
  const inside = yield* processInside(pid);
  const [program, ...args] = lumkin("listen");
  const enter = ["--target", `${inside}`, "--user", "--preserve-credentials", "--net", "--"];

  const server = yield* Effect.scoped(
    Effect.gen(function* () {
      const { child, stopped } = yield* runProgram(() =>
        spawn("nsenter", [...enter, program, ...args], {
          env: { PATH: process.env["PATH"] },
          stdio: ["ignore", "ignore", "inherit", "ipc"],
        }),
      );
      const listening = Effect.callback<Server>((resume) => {
        child.once("message", (_, handed) => {
          if (handed instanceof Server) {
            resume(Effect.succeed(handed));
          }
        });
      });

      return yield* Effect.raceFirst(listening, Deferred.await(stopped));
    }),
  );

  server.maxConnections = mostConnections;
  server.on("connection", (connection) => {
    connection.on("error", () => connection.destroy());
    take(connection);
  });
  yield* Effect.addFinalizer(() => Effect.sync(() => server.close()));
});

export const trustThenRun = (command: Command): Command => [
  "/bin/sh",
  "-c",
  `[ ! -w ${allCertificates} ] || cat ${ownCertificate} >> ${allCertificates}; exec "$@"`,
  "sh",
  ...command,
];

export const catching = Effect.fn("sealed.catching")(function* (folder: string, files: string) {
  const { certificate, open } = yield* Egress;
  const { hosts, take } = yield* open(folder);
  const hostsAt = join(files, "hosts");
  const certificateAt = join(files, "lumkin.crt");
  const scope = yield* Effect.scope;

  yield* Effect.promise(async () => {
    await writeFile(hostsAt, hostsFile([]));
    await writeFile(certificateAt, certificate);
  });

  const shared: ReadonlyArray<Shared> = [
    { folder: hostsAt, as: "/etc/hosts", writes: false },
    { folder: certificateAt, as: ownCertificate, writes: false },
  ];

  const start = Effect.fnUntraced(function* (pid: number) {
    const ready = yield* Deferred.make<void>();
    let listens = false;

    const point = Effect.fnUntraced(
      function* (names: ReadonlyArray<string>) {
        if (names.length > 0 && !listens) {
          yield* Effect.provideService(listenIn(pid, take), Scope.Scope, scope);
          listens = true;
        }
        yield* Effect.promise(() => writeFile(hostsAt, hostsFile(names)));
      },
      Effect.catchTag("Stopped", (cause) =>
        Effect.logWarning("Couldn't catch a sandbox's requests", cause),
      ),
    );

    yield* hosts.pipe(
      Stream.runForEach((names) =>
        Effect.andThen(point(names), Deferred.succeed(ready, undefined)),
      ),
      Effect.forkScoped,
    );
    yield* Deferred.await(ready);
  });

  return { shared, start };
});
