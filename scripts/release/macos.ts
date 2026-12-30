import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const root = join(import.meta.dirname, "../..");
const name = "lumkin-macos-arm64";
const built = join(root, "dist/lumkin");
const file = join(root, "dist", name);
const app = join(root, "packages/mac/dist/release/download");

const run = (command: string, ...args: ReadonlyArray<string>) =>
  execFileSync(command, args, { cwd: root, stdio: "inherit" });
const read = (command: string, ...args: ReadonlyArray<string>) =>
  execFileSync(command, args, { cwd: root, encoding: "utf8" }).trim();

const need = (met: boolean, otherwise: string) => {
  if (!met) {
    process.stderr.write(`${otherwise}\n`);
    process.exit(1);
  }
};

const { version } = JSON.parse(readFileSync(join(root, "whats-new.json"), "utf8"));
const tag = `v${version}`;

need(
  process.platform === "darwin" && process.arch === "arm64",
  "Run this on a Mac with Apple silicon.",
);
run("git", "fetch", "--quiet", "--tags", "origin", "main");
const commit = read("git", "rev-parse", "HEAD");
need(
  read("git", "status", "--porcelain") === "" && commit === read("git", "rev-parse", "origin/main"),
  "Check out the newest commit on main, with nothing changed.",
);
need(
  read("git", "tag", "--list", tag) === "",
  `${tag} is already tagged. Change whats-new.json to the next version first.`,
);

run("pnpm", "install", "--frozen-lockfile");
run("pnpm", "build", version);
need(read(built, "version") === version, `The build doesn't say it's ${version}.`);
execFileSync("pnpm", ["exec", "vitest", "run", "packages/server/test/system"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, LUMKIN_EXECUTABLE: built },
});

need(!readFileSync(built).includes(homedir()), "The build has your home folder's path in it.");
renameSync(built, file);
run("pnpm", "--filter", "@lumkin/mac", "release", version);

const files = [file, join(app, "Lumkin.dmg"), join(app, "Lumkin.xml")];
const checksums = files.map((made) => {
  const checksum = createHash("sha256").update(readFileSync(made)).digest("hex");

  return `${basename(made)} ${checksum}`;
});

const draft = JSON.parse(read("gh", "release", "list", "--json", "tagName,isDraft")).some(
  (release: { readonly tagName: string; readonly isDraft: boolean }) =>
    release.isDraft && release.tagName === tag,
);
if (!draft) {
  run("gh", "release", "create", tag, "--draft", "--title", tag, "--notes", "");
}
run("gh", "release", "upload", tag, ...files, "--clobber");

process.stdout.write(`
${name} and Lumkin for Mac are in the draft release for ${tag}. To release them, run:

git tag -s ${tag} -m ${tag} ${checksums.map((line) => `-m "${line}"`).join(" ")} ${commit} && git push origin ${tag}
`);
