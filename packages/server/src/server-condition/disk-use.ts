import { Duration, Effect } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const addsUpWithin = Duration.seconds(30);

const kinds: ReadonlyArray<readonly [RegExp, string]> = [
  [/^people\/[^/]+\/(workspace|groups)$/, "Files Lumkin works on"],
  [/^people\/[^/]+\/files$/, "Files in conversations"],
  [/^runtime\/sealed\/temporary$/, "Temporary files, cleared after a week"],
  [/^runtime(\/|$)/, "Programs and models Lumkin needs"],
  [/^(bucket-backup|database-blocks)(\/|$)/, "Backups being prepared"],
  [/^nooks(\/|$)/, "Nooks and what's in them"],
];
const rest = "Conversations, notes and everything else Lumkin keeps";

const kindOf = (path: string) => kinds.find(([pattern]) => pattern.test(path))?.[1] ?? rest;

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export const byKind = (said: string) => {
  const folders = said.split("\n").flatMap((line) => {
    const [, size, path] = /^(\d+)\t\.\/?(.*)$/.exec(line) ?? [];

    return size === undefined || path === undefined ? [] : [{ path, bytes: Number(size) * 1024 }];
  });
  const inside = new Map<string, number>();
  const used = new Map<string, number>();

  for (const { path, bytes } of folders) {
    if (path !== "") {
      inside.set(parentOf(path), (inside.get(parentOf(path)) ?? 0) + bytes);
    }
  }
  for (const { path, bytes } of folders) {
    const kind = kindOf(path);

    used.set(kind, (used.get(kind) ?? 0) + bytes - (inside.get(path) ?? 0));
  }

  return [...used]
    .map(([kind, bytes]) => ({ kind, bytes }))
    .toSorted((one, other) => other.bytes - one.bytes);
};

export const diskUse = Effect.fn("server.diskUse")(function* (data: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return yield* spawner
    .string(
      ChildProcess.make("du", ["-x", "-k", "-d", "3", "."], {
        cwd: data,
        stdin: "ignore",
        stderr: "ignore",
      }),
    )
    .pipe(Effect.map(byKind), Effect.timeout(addsUpWithin));
});
