import { constants } from "node:fs";
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { totalmem } from "node:os";
import { join, resolve } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Schedule,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";

import { dataDirectory } from "#data-directory.ts";
import { hasRoomFor } from "#disk.ts";
import { downloader } from "#downloads.ts";
import { ExecError, type ExecOptions, type ExecOutput } from "#environment/environment.ts";
import { local } from "#environment/local.ts";
import { Egress } from "#egress/egress.ts";
import { envFrom, EgressRules } from "#egress/rules.ts";
import { trusting } from "#egress/trusting.ts";
import {
  programIn,
  smolvm,
  SmolvmFailed,
  smolvmFolder,
  smolvmIn,
  smolvmVersion,
} from "#sandbox/smolvm.ts";
import { publicUrl } from "#login/public-url.ts";
import { catching, trusted } from "./catching.ts";
import { showing } from "./showing.ts";

const image = "node:26-trixie";
const megabytes = 4096;
const disk = 5 * 1000 ** 3;
const sitePort = 8000;
const idleAfter = Duration.toMillis(Duration.minutes(30));
const siteStartsWithin = Duration.seconds(90);
const extraTime = Duration.seconds(5);
const keptOutput = 4000;
const most = Math.max(1, Math.min(4, Math.floor(totalmem() / 2 / (megabytes * 1024 ** 2))));
const withoutIpv6 = "echo 1 > /proc/sys/net/ipv6/conf/eth0/disable_ipv6; exec sleep infinity";

export const insideFolder = "/work";
export const vmsFolder = "work-vms";

export class NoVm extends Data.TaggedError("NoVm")<{ readonly message: string }> {}

export type Place = { readonly id: string; readonly folder: string };
export type Site = { readonly command: string; readonly path: string };

type Up = {
  readonly port: number;
  readonly scope: Scope.Closeable;
  lastUsed: number;
  using: number;
  site: Site | null;
};

const quoted = (words: ReadonlyArray<string>) =>
  words.map((word) => `'${word.replaceAll("'", `'\\''`)}'`).join(" ");

const nameOf = (id: string) => `work-${id.slice(0, 13)}`;

const freePort = Effect.callback<number>((resume) => {
  const server = createServer();

  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    server.close(() => resume(Effect.succeed(port)));
  });
});

const isFree = (port: number) =>
  Effect.callback<boolean>((resume) => {
    const server = createServer();

    server.once("error", () => resume(Effect.succeed(false)));
    server.listen(port, "127.0.0.1", () => server.close(() => resume(Effect.succeed(true))));
  });

const canRun = Effect.tryPromise({
  try: async () => {
    if (smolvm === undefined) {
      throw new Error("no build");
    }
    if (process.platform === "linux") {
      await access("/dev/kvm", constants.R_OK | constants.W_OK);
    }
    return smolvm;
  },
  catch: () =>
    new NoVm({
      message:
        "The computer Lumkin runs on can't run a virtual machine, so code can't run here. Talking, drawing and editing files still work.",
    }),
});

const make = Effect.fnUntraced(function* (folder: string) {
  const state = join(folder, smolvmVersion);
  const made = join(folder, "made");
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof local>>>();
  const egress = yield* Egress;
  const rulesFor = yield* EgressRules;
  const smol = smolvmIn(programIn(folder), state);
  const run = (...args: Parameters<typeof smol>) => Effect.provide(smol(...args), services);
  const host = yield* Effect.orDie(local(folder));
  const up = new Map<string, Up>();
  const oneAtATime = yield* Semaphore.make(1);
  const download =
    smolvm === undefined
      ? undefined
      : yield* downloader("SmolVM", smolvmVersion, [smolvm], smolvmFolder(folder));

  const shownAt = yield* showing(yield* publicUrl);

  const stop = Effect.fnUntraced(function* (id: string) {
    const one = up.get(id);

    up.delete(id);
    yield* Effect.ignore(run(["machine", "stop"], "--name", nameOf(id)));
    if (one !== undefined) {
      yield* Scope.close(one.scope, Exit.void);
    }
  });

  const makeRoom = Effect.gen(function* () {
    if (up.size < most) {
      return;
    }
    const idle = [...up]
      .filter(([, { using }]) => using === 0)
      .toSorted(([, a], [, b]) => a.lastUsed - b.lastUsed)[0];

    if (idle === undefined) {
      return yield* new NoVm({
        message: `This computer is already running code for ${most} pieces of work. Try again when one of them has finished.`,
      });
    }
    yield* stop(idle[0]);
  });

  const portBefore = (id: string) =>
    Effect.promise(() => readFile(join(made, id), "utf8").then(Number, () => null));

  const create = Effect.fnUntraced(function* ({ id, folder: files }: Place, port: number) {
    if (!(yield* hasRoomFor(folder, disk))) {
      return yield* new NoVm({ message: "The disk is too full to run code here." });
    }
    yield* run(
      ["machine", "create"],
      "--name",
      nameOf(id),
      "--image",
      image,
      "--cpus",
      "4",
      "--mem",
      String(megabytes),
      "--net",
      "--net-backend",
      "virtio-net",
      "--block-private",
      "-p",
      `${port}:${sitePort}`,
      "--volume",
      `${files}:${insideFolder}`,
      "--",
      "sh",
      "-c",
      withoutIpv6,
    );
  });

  const start = Effect.fnUntraced(
    function* (place: Place) {
      yield* canRun;
      if (download === undefined) {
        return yield* new NoVm({ message: "There's no SmolVM for this computer." });
      }
      const downloaded = yield* download.finished("work");

      if (downloaded._tag !== "Ready") {
        return yield* new NoVm({
          message: `Couldn't download SmolVM, which code runs in.${downloaded._tag === "Failed" ? ` ${downloaded.message}` : ""}`,
        });
      }
      yield* makeRoom;
      yield* Effect.promise(() => mkdir(made, { recursive: true }));
      yield* Effect.promise(() => mkdir(place.folder, { recursive: true }));
      const before = yield* portBefore(place.id);
      const name = nameOf(place.id);

      if (before !== null) {
        yield* Effect.ignore(run(["machine", "stop"], "--name", name));
      }
      const port = before !== null && (yield* isFree(before)) ? before : yield* freePort;

      if (before === null) {
        yield* Effect.ignore(run(["machine", "delete"], "--name", name, "--force"));
        yield* create(place, port);
      } else if (port !== before) {
        yield* run(
          ["machine", "update"],
          "--name",
          name,
          "--remove-port",
          `${before}:${sitePort}`,
          "-p",
          `${port}:${sitePort}`,
        );
      }
      yield* Effect.promise(() => writeFile(join(made, place.id), String(port)));
      const scope = yield* Scope.make();

      yield* Effect.gen(function* () {
        const { address, token, certificate } = yield* catching(place.folder).pipe(
          Effect.provideService(Egress, egress),
          Scope.provide(scope),
        );

        yield* smolvmIn(programIn(folder), state, { SMOLVM_INTERCEPTOR_TOKEN: token })(
          ["machine", "start"],
          "--name",
          name,
          "--mediated-egress",
          "--egress-interceptor",
          address,
        ).pipe(Effect.provide(services));
        yield* quickly(place.id, trusted(certificate));
      }).pipe(Effect.onError(() => Scope.close(scope, Exit.void)));
      const now = yield* Clock.currentTimeMillis;
      const one: Up = { port, scope, lastUsed: now, using: 0, site: null };

      up.set(place.id, one);
      return one;
    },
    Effect.catchTag("SmolvmFailed", ({ message }: SmolvmFailed) =>
      Effect.fail(new NoVm({ message: `The virtual machine didn't start. ${message}` })),
    ),
  );

  const using = (id: string) => {
    const one = up.get(id);

    if (one !== undefined) {
      one.using += 1;
    }
    return one;
  };

  const awake = (place: Place) =>
    Effect.suspend(() => {
      const one = using(place.id);

      return one === undefined
        ? oneAtATime.withPermit(
            Effect.suspend(() => {
              const already = using(place.id);

              return already === undefined
                ? Effect.tap(start(place), (made) => Effect.sync(() => (made.using += 1)))
                : Effect.succeed(already);
            }),
          )
        : Effect.succeed(one);
    });

  const release = (one: Up) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      one.using -= 1;
      one.lastUsed = now;
    });

  const inside = (id: string, script: string, env: Readonly<Record<string, string>> = {}) =>
    quoted([
      programIn(folder),
      "machine",
      "exec",
      "--state-dir",
      state,
      "--name",
      nameOf(id),
      ...Object.entries(env).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
      "--",
      "sh",
      "-c",
      script,
    ]);

  const quickly = (id: string, script: string, env: Readonly<Record<string, string>> = {}) =>
    Effect.scoped(
      Stream.runFold(
        host.exec(inside(id, script, env), { timeout: Duration.seconds(20) }),
        () => "",
        (said, output) =>
          output.type === "exit" ? said : said + new TextDecoder().decode(output.bytes),
      ),
    ).pipe(Effect.orElseSucceed(() => ""));

  const envIn = (place: Place) =>
    Effect.map(SubscriptionRef.get(rulesFor(place.folder)), (rules) => ({
      ...trusting,
      ...envFrom(rules),
    }));

  const exec = (place: Place, command: string, { timeout, cwd, env }: ExecOptions) =>
    Effect.gen(function* () {
      const one = yield* Effect.acquireRelease(awake(place), release);
      const all = { ...(yield* envIn(place)), ...env };
      const pid = `/tmp/lumkin-${crypto.randomUUID()}`;
      const seconds = Math.ceil(Duration.toSeconds(timeout));
      const script = [
        `cd ${quoted([cwd ?? insideFolder])} || exit 1`,
        `echo $$ > ${pid}`,
        `exec timeout -k 2 ${seconds} sh -c ${quoted([command])}`,
      ].join("\n");
      let ended = false;

      yield* Effect.addFinalizer(() =>
        ended || up.get(place.id) !== one
          ? Effect.void
          : quickly(place.id, `kill -TERM -- -$(cat ${pid}); rm -f ${pid}`),
      );

      return host
        .exec(inside(place.id, script, all), { timeout: Duration.sum(timeout, extraTime) })
        .pipe(
          Stream.map((output) => {
            if (output.type !== "exit") {
              return output;
            }
            ended = !output.timedOut;
            return output.exitCode === 124
              ? { type: "exit" as const, exitCode: undefined, timedOut: true }
              : output;
          }),
        );
    }).pipe(
      Effect.mapError((error) => new ExecError({ message: error.message })),
      Stream.unwrap,
    );

  const answers = (address: string) =>
    Effect.tryPromise((signal) => fetch(address, { signal, redirect: "manual" })).pipe(
      Effect.timeout("3 seconds"),
      Effect.filterOrFail(({ status }) => status < 400),
    );

  const open = Effect.fn("work.openSite")(function* (
    place: Place,
    site: Site,
    { again }: { readonly again: boolean },
  ) {
    const one = yield* Effect.acquireRelease(awake(place), release);
    const origin = `http://127.0.0.1:${one.port}`;
    const isSame = one.site?.command === site.command;

    if (isSame && !again && Option.isSome(yield* Effect.option(answers(origin + site.path)))) {
      return shownAt(origin, site.path);
    }
    one.site = null;
    yield* quickly(
      place.id,
      [
        "[ -f /tmp/lumkin-site ] && kill -TERM -- -$(cat /tmp/lumkin-site) 2> /dev/null",
        `cd ${insideFolder}`,
        `PORT=${sitePort} HOST=0.0.0.0 setsid sh -c ${quoted([site.command])} > /tmp/lumkin-site.log 2>&1 < /dev/null &`,
        "echo $! > /tmp/lumkin-site",
      ].join("\n"),
      yield* envIn(place),
    );
    const answered = yield* answers(origin + site.path).pipe(
      Effect.retry(Schedule.spaced("300 millis")),
      Effect.timeout(siteStartsWithin),
      Effect.option,
    );

    if (Option.isNone(answered)) {
      const said = yield* quickly(place.id, `tail -c ${keptOutput} /tmp/lumkin-site.log`);

      return yield* new NoVm({
        message: `Nothing answered on port ${sitePort} at ${site.path}. It has to listen on $HOST:$PORT. What it printed:\n${said.trim() || "(nothing)"}`,
      });
    }
    one.site = site;
    return shownAt(origin, site.path);
  }, Effect.scoped);

  const stopIdle = oneAtATime.withPermit(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const idle = [...up].filter(
        ([, { using, lastUsed }]) => using === 0 && lastUsed < now - idleAfter,
      );

      yield* Effect.forEach(idle, ([id]) => stop(id), { discard: true });
    }),
  );

  const stopAll = Effect.suspend(() =>
    Effect.forEach([...up.keys()], (id) => stop(id), { concurrency: "unbounded", discard: true }),
  ).pipe(Effect.timeoutOption("20 seconds"));

  const left = yield* Effect.promise(() => readdir(made).catch((): Array<string> => []));

  yield* Effect.addFinalizer(() => stopAll);
  yield* Effect.forkScoped(
    oneAtATime.withPermit(
      Effect.forEach(left, (id) => (up.has(id) ? Effect.void : stop(id)), { discard: true }),
    ),
  );
  yield* Effect.forkScoped(Effect.repeat(stopIdle, Schedule.spaced("1 minute")));

  return { exec, open };
});

type Vms = {
  readonly exec: (
    place: Place,
    command: string,
    options: ExecOptions,
  ) => Stream.Stream<ExecOutput, ExecError>;
  readonly open: (
    place: Place,
    site: Site,
    options: { readonly again: boolean },
  ) => Effect.Effect<string, NoVm>;
};

const noneHere = "This Lumkin doesn't run code.";

export const WorkVms = Context.Reference<Vms>("lumkin/work/WorkVms", {
  defaultValue: () => ({
    exec: () => Stream.fail(new ExecError({ message: noneHere })),
    open: () => Effect.fail(new NoVm({ message: noneHere })),
  }),
});

export const workVms = Layer.effect(
  WorkVms,
  Effect.flatMap(dataDirectory, (data) => make(join(resolve(data), vmsFolder))),
).pipe(Layer.provide([NodeServices.layer, Egress.layer]));
