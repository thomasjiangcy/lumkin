import { Duration, Effect, Semaphore } from "effect";

import { Environment, run } from "#environment/environment.ts";
import { record, workIn } from "./changes.ts";
import { GitHub, GitHubFailed } from "./github.ts";
import { workspaceOf } from "./workspace.ts";

const looksFor = Duration.seconds(60);
const pushesFor = Duration.minutes(10);
const shown = 2000;
const longestName = 40;

const oneAtATime = Semaphore.makeUnsafe(1);

const inVm = Effect.fnUntraced(function* (command: string, timeout: Duration.Duration) {
  const { exitCode, stdout, stderr } = yield* run(command, { timeout, maxOutputBytes: shown });

  return { worked: exitCode === 0, stdout: stdout.trim(), stderr: stderr.trim() };
});

export const committed = Effect.gen(function* () {
  const at = yield* Effect.mapError(
    inVm("git rev-parse --verify HEAD && git status --porcelain | head -20", looksFor),
    ({ message }) => message,
  );
  const [commit = "", ...left] = at.stdout.split("\n");

  if (!at.worked || !/^[0-9a-f]{40}$/.test(commit)) {
    return yield* Effect.fail(`There's no commit here yet. ${at.stderr}`.trim());
  }
  return left.length === 0
    ? commit
    : yield* Effect.fail(`Commit or remove these first:\n${left.join("\n")}`);
});

const branchFor = (piece: string, name: string) => {
  const words = name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, longestName)
    .replaceAll(/^-+|-+$/g, "");

  return `lumkin/${words === "" ? "work" : words}-${piece.slice(0, 4)}`;
};

const failed = (message: string) => new GitHubFailed({ message });

const whyNot = (said: string) =>
  /non-fast-forward|fetch first/.test(said)
    ? "The branch has commits on GitHub that aren't here. Ask Lumkin to bring them in first."
    : /workflow/.test(said)
      ? "Lumkin isn't allowed to change files under .github/workflows."
      : "The code didn't get to GitHub. Try again.";

export const openPullRequest = Effect.fn("work.openPullRequest")(
  function* (piece: string, version: number) {
    const { whileApproved, openPullRequest } = yield* GitHub;
    const { name, purpose, repository, prepared, opened } = yield* workIn(piece);

    if (repository === null || prepared === null || prepared.version !== version) {
      return yield* failed("Lumkin has changed it since. Look at it again first.");
    }
    const { title, description, commit } = prepared;

    if (opened?.commit === commit) {
      return;
    }
    const branch = opened?.branch ?? branchFor(piece, name ?? purpose ?? "");
    const pushed = yield* inVm(
      `git -c core.hooksPath=/dev/null -c credential.helper= push --no-verify https://github.com/${repository}.git ${commit}:refs/heads/${branch}`,
      pushesFor,
    ).pipe(
      Effect.provideServiceEffect(Environment, workspaceOf(piece)),
      Effect.mapError((error) => (error instanceof GitHubFailed ? error : failed(error.message))),
      whileApproved(piece, { repository, branch, commit }),
    );

    if (!pushed.worked) {
      yield* Effect.logWarning(`The push didn't work: ${pushed.stderr}`);
      return yield* failed(whyNot(pushed.stderr));
    }
    const { number, url } = yield* openPullRequest(
      repository,
      { branch, commit, title, description },
      opened?.number ?? null,
    );

    yield* record(piece, [{ kind: "opened", data: { title, commit, branch, number, url } }]);
  },
  (opening) => oneAtATime.withPermit(opening),
);
