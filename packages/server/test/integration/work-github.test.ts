import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Scope, Stream, SubscriptionRef } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { Egress } from "#egress/egress.ts";
import { envFrom, EgressRules } from "#egress/rules.ts";
import { Environment, run } from "#environment/environment.ts";
import { local } from "#environment/local.ts";
import * as LocalFiles from "#files/local.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { record, workIn } from "#work/changes.ts";
import { GitHub, GitHubAddresses } from "#work/github.ts";
import { readPiece, say, startPiece } from "#work/pieces.ts";
import { WorkVms } from "#work/vms.ts";
import { workspaceOf } from "#work/workspace.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { egressTo } from "./egress.ts";
import { ConnectedToEmulator, startEmulator } from "./emulator.ts";
import { startGitHub } from "./github-service.ts";
import { calling, says } from "./nooks/chatting.ts";
import { inNewDataDirectory, NewWorkspace, ServerDatabase } from "./new-database.ts";
import { ServerForOne } from "./one-person.ts";
import { soon } from "./waiting.ts";

const repository = "octo/site";
const clone = `git clone --quiet https://github.com/${repository}.git .`;

const machines = Layer.effect(
  WorkVms,
  Effect.gen(function* () {
    const { open, certificate } = yield* Egress;
    const rulesFor = yield* EgressRules;
    const services = yield* Effect.context<Effect.Services<ReturnType<typeof local>>>();
    const scope = yield* Effect.scope;
    const opened = new Map<string, { readonly port: number }>();
    const trusted = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const folder = await mkdtemp(join(tmpdir(), "lumkin-trusted-"));

        await writeFile(join(folder, "ca.pem"), certificate);
        return folder;
      }),
      (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
    );
    const proxyFor = Effect.fnUntraced(function* (folder: string) {
      const before = opened.get(folder);

      if (before !== undefined) {
        return before;
      }
      const { hosts, take } = yield* open(folder);
      const server = createServer().on("connect", (_, socket) => {
        if (socket instanceof Socket) {
          socket.write("HTTP/1.1 200 OK\r\n\r\n");
          take(socket);
        }
      });

      yield* Effect.forkScoped(Stream.runDrain(hosts));
      yield* Effect.callback<void>((resume) => {
        server.listen(0, "127.0.0.1", () => resume(Effect.void));
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => server.close()));
      const address = server.address();
      const made = { port: typeof address === "object" && address !== null ? address.port : 0 };

      opened.set(folder, made);
      return made;
    });

    return {
      open: () => Effect.die("not here"),
      exec: ({ folder }, command, options) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const { port } = yield* proxyFor(folder).pipe(
              Effect.provideService(Scope.Scope, scope),
            );
            const env = envFrom(yield* SubscriptionRef.get(rulesFor(folder)));
            const files = yield* Effect.orDie(local(folder));

            return files.exec(command, {
              ...options,
              env: {
                ...env,
                GIT_CONFIG_NOSYSTEM: "1",
                GIT_CONFIG_GLOBAL: "/dev/null",
                GIT_SSL_CAINFO: join(trusted, "ca.pem"),
                https_proxy: `http://127.0.0.1:${port}`,
              },
            });
          }).pipe(Effect.provideContext(services)),
        ),
    };
  }),
).pipe(Layer.provide(NodeServices.layer));

const get = (path: string) =>
  HttpClient.get(path).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  );
const post = (path: string, body: unknown) =>
  HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body), HttpClient.execute);

const inMachine = (piece: string, command: string) =>
  run(command, { timeout: Duration.seconds(20) }).pipe(
    Effect.provideServiceEffect(Environment, workspaceOf(piece)),
  );

const finished = (piece: string, words: string) =>
  readPiece(piece).pipe(
    Effect.filterOrFail(
      ({ working, said, reply }) => !working && said?.text === words && reply !== null,
    ),
    soon,
  );

const withGitHub = <A, E, R>(
  rules: ReadonlyArray<unknown>,
  test: (github: Effect.Success<typeof startGitHub>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const github = yield* startGitHub;
    const { url } = yield* startEmulator(rules);

    return yield* test(github).pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            Layer.merge(ServerForOne, Workers).pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([ConnectedToEmulator(url), NewWorkspace, toWorkers]),
              Layer.provideMerge([inProcess, toListeners]),
              Layer.provideMerge(
                inNewDataDirectory(
                  Layer.mergeAll(ServerDatabase, LocalOutputs.layer, LocalFiles.layer),
                ),
              ),
            ),
          ),
          Layer.provideMerge(machines),
          Layer.provide(egressTo(github.port)),
          Layer.provideMerge(
            Layer.succeed(GitHubAddresses, { web: "https://github.test", api: github.url }),
          ),
        ),
      ),
    );
  });

const connected = Effect.fnUntraced(function* (
  piece: string,
  { state }: Effect.Success<typeof startGitHub>,
) {
  const page = yield* Effect.flatMap(get(`/work/github/start?piece=${piece}`), (r) => r.text);
  const asked = /settings\/apps\/new\?state=([\w-]+)/.exec(page)?.[1] ?? "";
  const made = yield* get(`/work/github/made?code=good&state=${asked}`);

  state.installed = true;
  const back = yield* get(`/work/github/installed?installation_id=99&state=${asked}`);

  return { page, made: made.headers["location"], back: back.headers["location"], asked };
});

const first = (textContains: string, ...reply: ReadonlyArray<unknown>) => ({
  id: textContains,
  match: { textContains, hasToolResult: false },
  reply,
});
const after = { id: "after", match: { hasToolResult: true }, reply: [says("Right.")] };

const ran = {
  kind: "ran",
  data: { command: "npm test", path: null, output: "ok", did: "Ran it" },
} as const;

it.live("asks for GitHub when a repository needs it, and carries on once it's connected", () =>
  withGitHub(
    [
      first("Fix the title", calling("work__use_repository", { repository })),
      first(
        `I connected GitHub, with ${repository}.`,
        calling("workspace__shell", { command: clone }),
      ),
      after,
    ],
    (github) =>
      Effect.gen(function* () {
        const piece = yield* startPiece();

        yield* say(piece, "Fix the title");
        expect((yield* finished(piece, "Fix the title")).needs).toBe("github");
        expect((yield* get(`/work/github/made?code=good&state=made-up`)).status).toBe(400);
        expect((yield* get(`/work/github/start?piece=${crypto.randomUUID()}`)).status).toBe(404);

        const { page, made, back, asked } = yield* connected(piece, github);

        expect(page).toContain("&quot;public&quot;:false");
        expect(page).not.toContain("workflows");
        expect(made).toBe(`https://github.test/apps/lumkin-7/installations/new?state=${asked}`);
        expect(back).toBe(`/build/${piece}`);

        const now = yield* finished(piece, `I connected GitHub, with ${repository}.`);

        expect(now.needs).toBeNull();
        expect((yield* inMachine(piece, "git log --format=%s")).stdout.trim()).toBe("Start");
        expect(new Set(github.state.asked)).toEqual(new Set(["read read"]));
        expect(yield* Effect.flatMap(get("/api/work"), (r) => r.json)).toMatchObject({
          github: { account: "octo" },
        });
      }),
  ),
);

it.live("sends only the commit that was handed over, and only when they open it", () =>
  withGitHub(
    [
      first(
        "Is it ready",
        calling("work__hand_over", {
          eye: ["The title"],
          checked: [],
          unsure: ["Old phones"],
          pull_request: { title: "Shorter title", description: "It was too long." },
        }),
      ),
      after,
    ],
    (github) =>
      Effect.gen(function* () {
        const piece = yield* startPiece();

        yield* record(piece, [
          { kind: "named", data: { name: "The title, shorter" } },
          { kind: "needs-repository", data: { repository } },
        ]);
        yield* connected(piece, github);
        yield* inMachine(
          piece,
          `${clone} && git switch -q -c title && echo one > title.txt && git add . && git commit -qm One`,
        );
        const sneaky = yield* inMachine(
          piece,
          "git push https://github.com/octo/site.git HEAD:main",
        );

        expect(sneaky.exitCode).not.toBe(0);
        expect(yield* github.branches).toEqual(["main"]);

        yield* record(piece, [ran]);
        yield* inMachine(piece, "echo two > left.txt");
        yield* say(piece, "Is it ready");
        expect((yield* finished(piece, "Is it ready")).pullRequest).toBeNull();

        yield* inMachine(piece, "rm left.txt");
        yield* say(piece, "Is it ready now");
        const ready = yield* finished(piece, "Is it ready now");

        expect(ready.pullRequest).toMatchObject({ title: "Shorter title", opened: null });
        yield* inMachine(piece, "echo later > later.txt && git add . && git commit -qm Later");

        const opening = (version = 0) => post(`/api/work/${piece}/pull-request`, { version });

        expect((yield* opening(1)).status).toBe(422);
        const answers = yield* Effect.all(
          [opening(ready.pullRequest?.version), opening(ready.pullRequest?.version)],
          { concurrency: 2 },
        );

        expect(answers.map(({ status }) => status)).toEqual([204, 204]);
        const branch = `lumkin/the-title-shorter-${piece.slice(0, 4)}`;
        const { prepared, opened } = yield* workIn(piece);

        expect(yield* github.branches).toEqual([branch, "main"]);
        expect(yield* github.commitAt(branch)).toBe(prepared?.commit);
        expect(opened).toMatchObject({ number: 1, commit: prepared?.commit, branch });
        expect(github.state.pulls).toEqual([
          { title: "Shorter title", body: "It was too long.", head: branch, base: "main" },
        ]);
        expect(
          [...github.state.keys.values()].filter(({ contents }) => contents === "write"),
        ).toEqual([]);

        yield* record(piece, [ran]);
        yield* say(piece, "Is it ready again");
        const again = yield* finished(piece, "Is it ready again");

        expect(again.pullRequest).toMatchObject({ opened: { number: 1 }, isBehind: true });
        expect((yield* opening(again.pullRequest?.version)).status).toBe(204);
        expect((yield* readPiece(piece)).pullRequest?.isBehind).toBe(false);
        expect(github.state.pulls.length).toBe(1);
      }),
  ),
);

it.live("forgets GitHub, and keeps what it knew out of the machine", () =>
  withGitHub([], (github) =>
    Effect.gen(function* () {
      const piece = yield* startPiece();

      yield* record(piece, [{ kind: "needs-repository", data: { repository } }]);
      yield* connected(piece, github);
      const { stdout } = yield* inMachine(
        piece,
        `env; curl -s --cacert "$GIT_SSL_CAINFO" https://api.github.com/repos/octo/site -H "Authorization: Bearer $GH_TOKEN"`,
      );

      expect(stdout).toContain('"default_branch":"main"');
      expect(stdout).not.toContain("ghs_");

      yield* HttpClient.execute(HttpClientRequest.delete("/api/work-connections/github"));
      const { accounts } = yield* GitHub;

      expect(yield* accounts).toEqual([]);
      expect(github.state.installed).toBe(false);
      expect((yield* inMachine(piece, clone)).exitCode).not.toBe(0);
    }),
  ),
);

it.live("registers with the organization that owns a repository", () =>
  withGitHub([], () =>
    Effect.gen(function* () {
      const piece = yield* startPiece();

      yield* record(piece, [{ kind: "needs-repository", data: { repository: "acme/shop" } }]);
      const page = yield* Effect.flatMap(get(`/work/github/start?piece=${piece}`), (r) => r.text);

      expect(page).toContain("https://github.test/organizations/acme/settings/apps/new?state=");
    }),
  ),
);

it.live("carries on even when GitHub leaves out which piece it was for", () =>
  withGitHub([after], (github) =>
    Effect.gen(function* () {
      const piece = yield* startPiece();

      yield* record(piece, [{ kind: "needs-repository", data: { repository } }]);
      github.state.installed = false;
      const { back } = yield* connected(piece, github);

      expect(back).toBe(`/build/${piece}`);
      const other = yield* startPiece();

      yield* record(other, [{ kind: "needs-repository", data: { repository } }]);
      const again = yield* get("/work/github/installed?installation_id=3&setup_action=update");

      expect(again.headers["location"]).toBe("/build");
      expect((yield* workIn(other)).repository).toBe(repository);
    }),
  ),
);
