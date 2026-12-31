import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { beforeAll, expect, it } from "@effect/vitest";
import {
  Clock,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Redacted,
  Schedule,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import { TestClock } from "effect/testing";

import { DiskSpare } from "#disk.ts";
import { Egress } from "#egress/egress.ts";
import { placeholderFor, swapping } from "#credentials/placeholders.ts";
import { EgressRules, type Rule } from "#egress/rules.ts";
import { Environment, run, writeAll } from "#environment/environment.ts";
import { Environments, environmentsIn } from "#environment/environments.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { debian } from "#sealed/debian.ts";
import { gvisor } from "#sealed/gvisor.ts";
import { type Limits, sandboxesHold } from "#sealed/limits.ts";
import { SealedSystem } from "#sealed/system.ts";
import { isReady } from "#snapshots/image.ts";
import { SealedWorkspaces } from "#sealed/workspaces.ts";
import { threadFor } from "#external/threads.ts";
import { mainThread } from "#thread/threads.ts";
import { egressTo, serviceAnswering, signing } from "../egress.ts";
import { NewDatabase } from "../new-database.ts";
import { soon } from "../waiting.ts";
import { encode, environmentSuite } from "./suite.ts";

const timeout = Duration.seconds(40);
const roomy = { slice: "lumkin-tests.slice", together: "6G", each: "3G" };
const tight = { slice: "lumkin-tight-tests.slice", together: "6G", each: "400M" };
const watched = { slice: "lumkin-watched-tests.slice", together: "6G", each: "3G" };
const crowded = { slice: "lumkin-crowded-tests.slice", together: "600M", each: "500M" };

const outsideTmp = "/var/tmp";

const folders = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ directory: outsideTmp }));

  return { data: join(folder, "data"), temporaries: join(folder, "temporary") };
}).pipe(Effect.provide(NodeServices.layer));

type Folders = Effect.Success<typeof folders>;

const workspacesIn = (
  system: Layer.Layer<SealedSystem>,
  { data, temporaries }: Folders,
  limits: Limits = roomy,
  egress: Layer.Layer<Egress> = Egress.layer,
) =>
  SealedWorkspaces.layerIn(data, temporaries, limits).pipe(
    Layer.provide([system, egress, NodeServices.layer]),
  );

const workspaceAt = (system: Layer.Layer<SealedSystem>, folders: Folders, folder: string) =>
  Layer.effect(
    Environment,
    Effect.map(SealedWorkspaces, ({ at }) => at(folder)),
  ).pipe(Layer.provide(workspacesIn(system, folders)));

const onLinux = () => {
  let system: Layer.Layer<SealedSystem>;

  beforeAll(
    () =>
      Effect.gen(function* () {
        const built = yield* Layer.build(
          SealedSystem.layerFrom(join(tmpdir(), "lumkin-sealed-workspaces"), {
            gvisor,
            debian,
            packages: ["ca-certificates", "curl", "libatomic1", "python3"],
          }).pipe(Layer.provide(NodeServices.layer)),
        );
        const { keepReady, images } = Context.get(built, SealedSystem);

        yield* keepReady;
        yield* Stream.runHead(Stream.filter(images, (all) => all.some(isReady)));
        system = Layer.succeedContext(built);
      }).pipe(Scope.provide(Scope.makeUnsafe()), Effect.runPromise),
    60_000,
  );

  const Sealed = Layer.unwrap(
    Effect.map(folders, (at) => workspaceAt(system, at, join(at.data, "people/someone/workspace"))),
  );

  environmentSuite("sealed", Sealed);

  it.live("keeps workspaces apart, and what's in /tmp for the next time", () =>
    Effect.gen(function* () {
      const at = yield* folders;
      const mine = join(at.data, "people/one/workspace");
      const theirs = join(at.data, "people/other/workspace");
      const mineNow = workspaceAt(system, at, mine);

      mkdirSync(at.data, { recursive: true });
      writeFileSync(join(at.data, "secret.key"), "a secret");
      yield* Effect.andThen(
        writeAll("plan.txt", encode("Buy milk.")),
        run("echo kept > /tmp/note", { timeout }),
      ).pipe(Effect.provide(mineNow));

      const looking = `cat ${mine}/plan.txt ${at.data}/secret.key /tmp/note; ls ${at.data}/people`;
      const seen = yield* run(looking, { timeout }).pipe(
        Effect.provide(workspaceAt(system, at, theirs)),
      );

      expect(seen.stdout).toBe("other\n");
      expect((yield* run(looking, { timeout }).pipe(Effect.provide(mineNow))).stdout).toBe(
        "Buy milk.kept\none\n",
      );
    }).pipe(Effect.scoped),
  );

  it.live("sends requests a rule matches through Lumkin, and leaves the others alone", () =>
    Effect.gen(function* () {
      const at = yield* folders;
      const rules = yield* SubscriptionRef.make<ReadonlyArray<Rule>>([]);
      const port = yield* serviceAnswering(({ headers }, response) => {
        response.end(`${String(headers["x-sent-to"])} got ${headers.authorization}`);
      });
      const rule = (...hosts: ReadonlyArray<string>): Rule => ({ hosts, handlers: [signing] });
      const asking = (host: string) =>
        [
          "import ssl, urllib.request",
          `request = urllib.request.Request('https://${host}/', headers={'Authorization': 'Bearer placeholder'})`,
          "try: print(urllib.request.urlopen(request, timeout=10).read().decode())",
          "except Exception as error: print('failed', error)",
        ].join("\n");
      const ask = (host: string) =>
        Effect.map(run(`python3 -c "${asking(host)}"`, { timeout }), ({ stdout }) => stdout.trim());

      yield* Effect.gen(function* () {
        expect(yield* ask("one.example")).toContain("failed");

        yield* SubscriptionRef.set(rules, [rule("one.example")]);
        yield* soon(
          Effect.filterOrFail(ask("one.example"), (said) => said === "one.example got Bearer real"),
        );
        yield* SubscriptionRef.set(rules, [rule("one.example", "two.example")]);
        yield* soon(
          Effect.filterOrFail(ask("two.example"), (said) => said === "two.example got Bearer real"),
        );
        expect(
          (yield* run("curl -sS -o /dev/null -w '%{http_code} %{remote_ip}' https://example.com", {
            timeout,
          })).stdout,
        ).toMatch(/^200 (?!10\.77\.)/);
        expect(
          (yield* run("curl -sS -m 5 http://10.77.9.1:80 http://10.77.9.1:22 2>&1; env", {
            timeout,
          })).stdout,
        ).not.toMatch(/got|Bearer real/);

        yield* SubscriptionRef.set(rules, [
          {
            hosts: ["one.example"],
            handlers: [swapping("PLANNER_TOKEN", Redacted.make("a real token"))],
            env: { PLANNER_TOKEN: placeholderFor("PLANNER_TOKEN") },
          },
        ]);
        yield* soon(
          Effect.filterOrFail(
            run(
              `curl -sS -H "Authorization: Bearer $PLANNER_TOKEN" https://one.example; echo; env; cat /proc/*/environ`,
              { timeout },
            ),
            ({ stdout }) =>
              stdout.startsWith("one.example got Bearer a real token\n") &&
              stdout.includes("PLANNER_TOKEN=lumkin-PLANNER_TOKEN-placeholder") &&
              stdout.split("a real token").length === 2,
          ),
        );

        yield* SubscriptionRef.set(rules, []);
        yield* soon(Effect.filterOrFail(ask("one.example"), (said) => said.startsWith("failed")));
        expect((yield* run("env", { timeout })).stdout).not.toContain("PLANNER_TOKEN");
      }).pipe(
        Effect.provide(
          Layer.effect(
            Environment,
            Effect.map(SealedWorkspaces, ({ at: open }) =>
              open(join(at.data, "people/one/workspace")),
            ),
          ).pipe(
            Layer.provide(workspacesIn(system, at, roomy, egressTo(port))),
            Layer.provide(Layer.succeed(EgressRules, () => rules)),
          ),
        ),
      );
    }).pipe(Effect.scoped),
  );

  it.live("calls the folder the same everywhere, and still finds it at its address outside", () =>
    Effect.gen(function* () {
      const at = yield* folders;
      const folder = join(at.data, "people/one/workspace");

      yield* Effect.gen(function* () {
        const { readFile } = yield* Environment;

        yield* writeAll(join(folder, "plan.txt"), encode("Buy milk."));
        expect(
          (yield* run(`pwd; cat plan.txt; mv plan.txt ${folder}/done.txt; ls`, { timeout })).stdout,
        ).toBe("/workspace\nBuy milk.done.txt\n");
        for (const path of ["done.txt", "/workspace/done.txt", join(folder, "done.txt")]) {
          expect(yield* Stream.mkString(Stream.decodeText(readFile(path)))).toBe("Buy milk.");
        }
      }).pipe(Effect.provide(workspaceAt(system, at, folder)));
      expect(readFileSync(join(folder, "done.txt"), "utf8")).toBe("Buy milk.");
    }).pipe(Effect.scoped),
  );

  it.live("installs a program when it's needed", () =>
    Effect.gen(function* () {
      const at = yield* folders;
      const install = "apt-get update -qq && apt-get install -y -qq --no-install-recommends tree";

      yield* Effect.gen(function* () {
        expect((yield* run("tree --version", { timeout })).exitCode).toBe(127);
        expect(yield* run(install, { timeout })).toMatchObject({ exitCode: 0 });
        expect((yield* run("tree --version", { timeout })).stdout).toContain("tree v");
      }).pipe(Effect.provide(workspaceAt(system, at, join(at.data, "people/one/workspace"))));
    }).pipe(Effect.scoped),
  );

  it.live("clears what's a week old from every /tmp each day, whether or not it's used", () =>
    Effect.gen(function* () {
      const at = yield* folders;
      const quiet = join(at.data, "people/one/groups/quiet");
      const removed = join(at.data, "people/one/groups/removed");
      const notes = () =>
        readdirSync(at.temporaries).flatMap((name) => readdirSync(join(at.temporaries, name)));
      const untilThereAre = (count: number, meanwhile: Effect.Effect<void>) =>
        Effect.repeat(Effect.andThen(meanwhile, Effect.sync(notes)), {
          until: ({ length }) => length === count,
          schedule: Schedule.forever,
        });
      const aMoment = TestClock.withLive(Effect.sleep("20 millis"));

      for (const [folder, name] of [
        [quiet, "kept"],
        [removed, "gone"],
      ] as const) {
        yield* run(`mkdir /tmp/${name}; echo note > /tmp/${name}/note`, { timeout }).pipe(
          Effect.provide(workspaceAt(system, at, folder)),
        );
      }
      expect(notes().toSorted()).toEqual(["gone", "kept"]);

      rmdirSync(removed);
      const now = yield* Clock.currentTimeMillis;

      yield* Effect.gen(function* () {
        yield* TestClock.setTime(now + Duration.toMillis("6 days"));
        yield* Layer.build(workspacesIn(system, at));
        expect(yield* untilThereAre(1, aMoment)).toEqual(["kept"]);
        yield* untilThereAre(0, Effect.andThen(TestClock.adjust("1 day"), aMoment));
      }).pipe(Effect.provide(TestClock.layer()));
    }).pipe(Effect.scoped),
  );

  it.live("lets nobody see another person's files, nor a group see the files of who is in it", () =>
    Effect.gen(function* () {
      const at = yield* folders;
      const personIn = (name: string) =>
        Layer.merge(environmentsIn(join(at.data, "people", name)), NewDatabase);
      const inThread = (threadId: string, command: string) =>
        Effect.flatMap(Environments, ({ forThread }) => forThread(threadId)).pipe(
          Effect.flatMap((environment) =>
            Effect.provideService(run(command, { timeout }), Environment, environment),
          ),
          Effect.map(({ stdout }) => stdout.split("\n").filter((line) => line !== "")),
        );

      yield* Effect.gen(function* () {
        const ana = yield* Layer.build(personIn("ana"));
        const ben = yield* Layer.build(personIn("ben"));
        const placesOfAna = yield* Effect.gen(function* () {
          const family = yield* threadFor("telegram", "-100", "shared");
          const climbing = yield* threadFor("telegram", "-200", "shared");

          return { ana: yield* mainThread(), family: family.threadId, climbing: climbing.threadId };
        }).pipe(Effect.provideContext(ana));
        const places = [
          ...Object.entries(placesOfAna).map(([name, threadId]) => ({ name, threadId, of: ana })),
          { name: "ben", threadId: yield* Effect.provideContext(mainThread(), ben), of: ben },
        ];
        const everywhere = (command: (name: string) => string) =>
          Effect.forEach(
            places,
            ({ name, threadId, of }) =>
              Effect.provideContext(inThread(threadId, command(name)), of),
            { concurrency: "unbounded" },
          );

        mkdirSync(at.data, { recursive: true });
        writeFileSync(join(at.data, "secret.key"), "a secret");
        yield* everywhere(
          (name) => `echo "${name}'s file" > kept.txt; echo "${name}'s note" > /tmp/note`,
        );

        const seen = yield* everywhere(
          () =>
            `grep -RhsE "'s (file|note)|a secret" ${at.data}/people ${at.data}/secret.key /tmp; ls -A ${at.data}/people`,
        );

        expect(seen.map((lines) => lines.toSorted())).toEqual([
          ["ana", "ana's file", "ana's note"],
          ["ana", "family's file", "family's note"],
          ["ana", "climbing's file", "climbing's note"],
          ["ben", "ben's file", "ben's note"],
        ]);
      }).pipe(
        Effect.provide(
          Workspaces.layerOverSealed.pipe(Layer.provide([workspacesIn(system, at), system])),
        ),
      );
    }).pipe(Effect.scoped),
  );

  it.live(
    "stops only the workspace that uses too much memory, says why, and works again after",
    () =>
      Effect.gen(function* () {
        const at = yield* folders;

        yield* Effect.gen(function* () {
          const { at: open } = yield* SealedWorkspaces;
          const inside = (name: string, command: string) =>
            Effect.provideService(
              run(command, { timeout }),
              Environment,
              open(join(at.data, name, "workspace")),
            );

          yield* inside("ordinary", "echo here > /var/mark");
          const [greedy, ordinary] = yield* Effect.all(
            [
              Effect.flip(inside("greedy", "perl -e '$x = q(a) x 2_000_000_000; sleep 5'")),
              inside("ordinary", "sleep 3; cat /var/mark"),
            ],
            { concurrency: "unbounded" },
          );

          expect(greedy).toMatchObject({
            _tag: "ExecError",
            message: "It used too much memory, so everything running here was stopped.",
          });
          expect(ordinary.stdout).toBe("here\n");
          expect((yield* inside("greedy", "echo back")).stdout).toBe("back\n");
        }).pipe(Effect.provide(workspacesIn(system, at, tight)));
      }).pipe(Effect.scoped),
  );

  it.live("knows how much memory everything in workspaces holds", () =>
    Effect.gen(function* () {
      const at = yield* folders;

      yield* Effect.gen(function* () {
        const { at: open } = yield* SealedWorkspaces;

        yield* run("perl -e 'vec($x, 299_999_999, 8) = 1; sleep 60'", { timeout }).pipe(
          Effect.provideService(Environment, open(join(at.data, "holding", "workspace"))),
          Effect.forkScoped,
        );
        const { bytes, pids } = yield* sandboxesHold(watched.slice).pipe(
          Effect.repeat({
            until: ({ bytes }) => bytes > 300_000_000,
            schedule: Schedule.spaced("250 millis"),
          }),
          Effect.timeout("20 seconds"),
          Effect.provide(NodeServices.layer),
        );

        expect(bytes).toBeLessThan(450_000_000);
        expect(pids.length).toBeGreaterThan(1);
        expect(pids).not.toContain(process.pid);
      }).pipe(Effect.provide(workspacesIn(system, at, watched)));
    }).pipe(Effect.scoped),
  );

  it.live(
    "stops the largest when all workspaces together run low on memory, and the rest go on",
    () =>
      Effect.gen(function* () {
        const at = yield* folders;

        yield* Effect.gen(function* () {
          const { at: open } = yield* SealedWorkspaces;
          const ended = yield* Effect.forEach(
            Array.from({ length: 7 }, (_, index) => join(at.data, `${index}`, "workspace")),
            (folder) =>
              run("sleep 6; echo finished", { timeout }).pipe(
                Effect.map(({ stdout }) => stdout.trim()),
                Effect.catchTag("ExecError", ({ message }) => Effect.succeed(message)),
                Effect.provideService(Environment, open(folder)),
              ),
            { concurrency: "unbounded" },
          );

          expect(new Set(ended)).toEqual(
            new Set([
              "finished",
              "The server ran low on memory for commands, so everything running here was stopped.",
            ]),
          );
        }).pipe(Effect.provide(workspacesIn(system, at, crowded)));
      }).pipe(Effect.scoped),
  );

  it.live("stops what fills the disk, says why, and leaves room to tidy up", () =>
    Effect.gen(function* () {
      const filling = yield* Effect.flip(
        run("while :; do head -c 50000000 /dev/zero >> large; sleep 0.05; done", { timeout }),
      );

      expect(filling).toMatchObject({
        message: "The disk is almost full, so everything running here was stopped.",
      });
      expect(yield* run("rm large && ls -A", { timeout })).toMatchObject({
        exitCode: 0,
        stdout: "",
      });
    }).pipe(Effect.provide(Sealed), Effect.provideService(DiskSpare, Number.MAX_SAFE_INTEGER)),
  );

  it.live("won't open a workspace that's a link to another folder", () =>
    Effect.gen(function* () {
      const at = yield* folders;
      const workspace = join(at.data, "people/someone/workspace");
      const other = join(at.data, "people/other");

      mkdirSync(other, { recursive: true });
      mkdirSync(join(at.data, "people/someone"));
      symlinkSync(other, workspace);
      expect(
        yield* run("ls", { timeout }).pipe(
          Effect.provide(workspaceAt(system, at, workspace)),
          Effect.flip,
        ),
      ).toMatchObject({ message: "This workspace's folder is a link to another." });
    }).pipe(Effect.scoped),
  );

  it.live("closes five minutes after it was last used", () =>
    Effect.gen(function* () {
      const look = run("cat /var/mark", { timeout });

      yield* run("echo here > /var/mark", { timeout });
      yield* TestClock.adjust("4 minutes");
      expect((yield* look).stdout).toBe("here\n");
      yield* TestClock.adjust("4 minutes");
      expect((yield* look).stdout).toBe("here\n");
      yield* TestClock.adjust("6 minutes");
      expect((yield* look).stdout).toBe("");
    }).pipe(Effect.provide(Layer.provideMerge(Sealed, TestClock.layer()))),
  );
};

it.live("never works outside a sandbox when it can't open one", () =>
  Effect.gen(function* () {
    const at = yield* folders;
    const absent = SealedSystem.layerFrom(join(at.temporaries, "system"), {
      gvisor: undefined,
      debian: undefined,
      packages: [],
    }).pipe(Layer.provide(NodeServices.layer));

    yield* Effect.gen(function* () {
      const { sizeOf } = yield* Environment;

      expect(yield* Effect.flip(run("echo hi", { timeout }))).toMatchObject({
        _tag: "ExecError",
        message: "The system for commands is still being prepared. Try again in a few minutes.",
      });
      expect(yield* Effect.flip(sizeOf("plan.txt"))).toMatchObject({ _tag: "FileError" });
    }).pipe(Effect.provide(workspaceAt(absent, at, join(at.data, "workspace"))));
  }).pipe(Effect.scoped),
);

if (process.platform === "linux") {
  onLinux();
}
