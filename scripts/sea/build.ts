// Builds Lumkin as a single executable for this platform, at dist/lumkin. It is the Node that runs
// this script, with the server bundled into it, so it needs nothing else installed.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { build } from "esbuild";

const root = join(import.meta.dirname, "../..");
const dist = join(root, "dist");
const bundle = join(dist, "lumkin.cjs");
const config = join(dist, "sea-config.json");
const executable = join(dist, "lumkin");

// The tag being built, such as `v0.1.0`, or the commit when there is no tag on it.
const describe = execFileSync("git", ["describe", "--tags", "--always", "--dirty"], {
  cwd: root,
  encoding: "utf8",
});
const version = describe.trim().replace(/^v/, "");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);

// Node runs a single executable's code as CommonJS.
await build({
  entryPoints: [join(root, "packages/server/src/main.ts")],
  bundle: true,
  platform: "node",
  target: `node${process.versions.node}`,
  format: "cjs",
  outfile: bundle,
  define: { LUMKIN_VERSION: JSON.stringify(version) },
  logLevel: "warning",
});

writeFileSync(
  config,
  JSON.stringify({
    main: bundle,
    output: executable,
    // Without it, Node's default can fail to find where to put the code in its own binary.
    executable: process.execPath,
    disableExperimentalSEAWarning: true,
  }),
);
execFileSync(process.execPath, ["--build-sea", config], { stdio: "inherit" });

// macOS refuses to run a binary whose signature no longer matches, so sign it for this machine.
if (process.platform === "darwin") {
  execFileSync("codesign", ["--remove-signature", executable]);
  execFileSync("codesign", ["--sign", "-", executable]);
}

rmSync(bundle);
rmSync(config);
