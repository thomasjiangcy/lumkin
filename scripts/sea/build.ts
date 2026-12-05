// Builds Lumkin as a single executable for this platform, at dist/lumkin. It is the Node that runs
// this script, with the server bundled into it, so it needs nothing else installed.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { build } from "esbuild";

const root = join(import.meta.dirname, "../..");
const dist = join(root, "dist");
const bundle = join(dist, "lumkin.cjs");
const config = join(dist, "sea-config.json");
const executable = join(dist, "lumkin");
const pages = join(root, "packages/web/dist");

// The tag being built, such as `v0.1.0`, or the commit when there is no tag on it.
const describe = execFileSync("git", ["describe", "--tags", "--always", "--dirty"], {
  cwd: root,
  encoding: "utf8",
});
const version = describe.trim().replace(/^v/, "");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);

// The server reads each page's files as assets named `web/<path>`.
execFileSync("pnpm", ["--filter", "@lumkin/web", "build"], { cwd: root, stdio: "inherit" });
const assets = Object.fromEntries(
  readdirSync(pages, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);
      return [`web/${file.slice(pages.length + 1)}`, file];
    }),
);

const server = createRequire(join(root, "packages/server/package.json"));
const platform = `${process.platform}-${process.arch}`;

// node-pty is a native module, which can't be bundled. Its own files are carried as assets named
// `node-pty/<path>`, for this platform only, and the server unpacks them to load it.
const pty = dirname(server.resolve("node-pty/package.json"));
const ptyFiles = [
  "package.json",
  ...readdirSync(join(pty, "lib"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js") && !file.endsWith(".test.js"))
    .map((file) => join("lib", file)),
  ...readdirSync(join(pty, "prebuilds", platform)).map((file) => join("prebuilds", platform, file)),
];
for (const file of ptyFiles) {
  assets[`node-pty/${file}`] = join(pty, file);
}

// The Claude Code the Agent SDK was made for, which a release downloads from Anthropic the first time
// it's wanted, and checks against the SDK's own checksum.
const sdk = dirname(server.resolve("@anthropic-ai/claude-agent-sdk"));
const manifest = JSON.parse(readFileSync(join(sdk, "manifest.json"), "utf8"));
const claudeCode = {
  version: manifest.version,
  platform,
  checksum: manifest.platforms[platform].checksum,
  size: manifest.platforms[platform].size,
};

// Node runs a single executable's code as CommonJS.
await build({
  entryPoints: [join(root, "packages/server/src/main.ts")],
  bundle: true,
  platform: "node",
  target: `node${process.versions.node}`,
  format: "cjs",
  outfile: bundle,
  define: {
    LUMKIN_VERSION: JSON.stringify(version),
    LUMKIN_CLAUDE_CODE: JSON.stringify(claudeCode),
    // The Agent SDK finds files from where it is. In the executable, that's the executable.
    "import.meta.url": "__lumkinFileUrl",
  },
  banner: { js: 'var __lumkinFileUrl = require("node:url").pathToFileURL(process.execPath).href;' },
  external: ["node-pty"],
  // Only run from source does the server read `import.meta`, to find the pages' files.
  logOverride: { "empty-import-meta": "silent" },
  logLevel: "warning",
});

// Scripts run on worker threads, which the server starts from this asset.
const worker = join(dist, "codemode-worker.cjs");
await build({
  entryPoints: [join(root, "packages/server/src/codemode/worker.ts")],
  bundle: true,
  platform: "node",
  target: `node${process.versions.node}`,
  format: "cjs",
  outfile: worker,
  logLevel: "warning",
});
assets["codemode-worker.cjs"] = worker;

writeFileSync(
  config,
  JSON.stringify({
    main: bundle,
    output: executable,
    // Without it, Node's default can fail to find where to put the code in its own binary.
    executable: process.execPath,
    disableExperimentalSEAWarning: true,
    assets,
  }),
);
execFileSync(process.execPath, ["--build-sea", config], { stdio: "inherit" });

// macOS refuses to run a binary whose signature no longer matches, so sign it for this machine.
if (process.platform === "darwin") {
  execFileSync("codesign", ["--remove-signature", executable]);
  execFileSync("codesign", ["--sign", "-", executable]);
}

rmSync(bundle);
rmSync(worker);
rmSync(config);
