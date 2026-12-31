import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

import { build } from "esbuild";

import { licenses } from "./licenses.ts";

const root = join(import.meta.dirname, "../..");
const dist = join(root, "dist");
const bundle = join(dist, "lumkin.cjs");
const config = join(dist, "sea-config.json");
const executable = join(dist, "lumkin");
const pages = join(root, "packages/web/dist");

const describe = () =>
  execFileSync("git", ["describe", "--tags", "--always", "--dirty"], {
    cwd: root,
    encoding: "utf8",
  });
const version = process.argv[2] ?? describe().trim().replace(/^v/, "");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);

execFileSync("pnpm", ["--filter", "@lumkin/web", "build"], { cwd: root, stdio: "inherit" });
const assets = Object.fromEntries(
  readdirSync(pages, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);
      return [`web/${file.slice(pages.length + 1)}`, file];
    }),
);

execFileSync(process.execPath, [join(root, "packages/nook/build.ts")], { stdio: "inherit" });
const carry = (folder: string, name: string, leaveOut = /^$/) => {
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const file = path.slice(folder.length + 1);

    if (entry.isFile() && !leaveOut.test(file)) {
      assets[`${name}/${file}`] = path;
    }
  }
};
const parts = join(root, "packages/nook/dist");
carry(parts, "nook", /^types\//);
carry(join(parts, "types"), "nook-tools/types");

const server = createRequire(join(root, "packages/server/package.json"));
const platform = `${process.platform}-${process.arch}`;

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

carry(join(root, "packages/server/src/skills"), "skills", /\.ts$/);
if (process.platform === "linux") {
  for (const name of ["passt", "pasta"]) {
    assets[`passt/${name}`] = join(
      root,
      `packages/server/src/sealed/passt/${name}-linux-${process.arch}`,
    );
  }
}
assets["libav.wasm"] = server.resolve("@moq/libav/libav.wasm");
assets["pictures.wasm"] = join(root, "packages/server/src/video/ffmpeg/pictures.wasm");
assets["mtcute.wasm"] = server.resolve("@mtcute/wasm/mtcute.wasm");

const baileys = createRequire(server.resolve("baileys"));
for (const name of ["simd.wasm", "nosimd.wasm"]) {
  assets[`baileys-${name}`] = join(dirname(baileys.resolve("baileys-core")), "wasm", name);
}

const besides = (folder: string, name: string) => realpathSync(join(folder, "..", name));
const installed = (name: string) => realpathSync(join(root, "packages/server/node_modules", name));

const abi = process.platform === "linux" ? "-gnu" : "";
const nookTools = {
  oxlint: installed("oxlint"),
  [`@oxlint/binding-${platform}${abi}`]: besides(
    installed("oxlint"),
    `@oxlint/binding-${platform}${abi}`,
  ),
  oxfmt: installed("oxfmt"),
  tinypool: besides(installed("oxfmt"), "tinypool"),
  [`@oxfmt/binding-${platform}${abi}`]: besides(
    installed("oxfmt"),
    `@oxfmt/binding-${platform}${abi}`,
  ),
  [`@tsrs/${platform}${abi}`]: besides(installed("tsrs"), `@tsrs/${platform}${abi}`),
};
for (const [name, folder] of Object.entries(nookTools)) {
  carry(folder, `nook-tools/node_modules/${name}`);
}
assets["nook-tools/bridge.cjs"] = join(root, "packages/server/src/nooks/bridge.cjs");
carry(
  installed("playwright-core"),
  "playwright/node_modules/playwright-core",
  /^(types|lib\/vite)\//,
);
const transcribe = realpathSync(join(root, "packages/server/node_modules/transcribe-cpp"));
const koffi = besides(transcribe, "koffi");
const engine = `@transcribe-cpp/${platform}-${process.platform === "darwin" ? "metal" : "cpu-vulkan"}`;
const transcribePackages = {
  "transcribe-cpp": transcribe,
  koffi,
  [engine]: besides(transcribe, engine),
  [`@koromix/koffi-${platform}`]: besides(koffi, `@koromix/koffi-${platform}`),
};
const leftOut =
  /^(src\/koffi\/src\/(?!static\.c?js$)|(?:vendor|doc|lib|scripts)\/)|\.d\.ts$|ggml-vulkan|musl/;
for (const [name, folder] of Object.entries(transcribePackages)) {
  carry(folder, `transcribe/node_modules/${name}`, leftOut);
}

const sharp = installed("sharp");
const sharpPackages = {
  sharp,
  ...Object.fromEntries(
    ["detect-libc", "semver", "@img/colour"].map((name) => [name, besides(sharp, name)]),
  ),
  [`@img/sharp-${platform}`]: besides(sharp, `@img/sharp-${platform}`),
  [`@img/sharp-libvips-${platform}`]: besides(sharp, `@img/sharp-libvips-${platform}`),
};
for (const [name, folder] of Object.entries(sharpPackages)) {
  carry(folder, `sharp/node_modules/${name}`, /^(src|install|bin)\/|glib-2\.0|\.(mjs|d\.c?ts)$/);
}

const onnx = realpathSync(join(root, "packages/server/node_modules/onnxruntime-node"));
const onnxCommon = besides(onnx, "onnxruntime-common");
const onnxNative = `bin/napi-v6/${process.platform}/${process.arch}`;
const onnxLibrary =
  process.platform === "darwin" ? "libonnxruntime.1.dylib" : "libonnxruntime.so.1";
const embedFiles = {
  "onnxruntime-node": {
    folder: onnx,
    files: [
      "package.json",
      `${onnxNative}/onnxruntime_binding.node`,
      `${onnxNative}/${onnxLibrary}`,
    ],
    scripts: "dist",
  },
  "onnxruntime-common": { folder: onnxCommon, files: ["package.json"], scripts: "dist/cjs" },
};
for (const [name, { folder, files, scripts }] of Object.entries(embedFiles)) {
  const loaded = readdirSync(join(folder, scripts)).filter((file) => /\.js(on)?$/.test(file));

  for (const file of [...files, ...loaded.map((file) => join(scripts, file))]) {
    assets[`embed/node_modules/${name}/${file}`] = join(folder, file);
  }
}

const sdk = dirname(server.resolve("@anthropic-ai/claude-agent-sdk"));
const manifest = JSON.parse(readFileSync(join(sdk, "manifest.json"), "utf8"));
const claudeCode = {
  version: manifest.version,
  platform,
  checksum: manifest.platforms[platform].checksum,
  size: manifest.platforms[platform].size,
};

await build({
  entryPoints: [join(root, "packages/server/src/cli/main.ts")],
  bundle: true,
  platform: "node",
  target: `node${process.versions.node}`,
  format: "cjs",
  outfile: bundle,
  define: {
    LUMKIN_VERSION: JSON.stringify(version),
    LUMKIN_CLAUDE_CODE: JSON.stringify(claudeCode),
    "import.meta.url": "__lumkinFileUrl",
  },
  banner: { js: 'var __lumkinFileUrl = require("node:url").pathToFileURL(process.execPath).href;' },
  external: ["node-pty", "onnxruntime-node", "playwright-core", "sharp", "transcribe-cpp"],
  logOverride: { "empty-import-meta": "silent" },
  logLevel: "warning",
});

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

const licensesFile = join(dist, "licenses.txt");
writeFileSync(licensesFile, licenses());
assets["licenses.txt"] = licensesFile;

writeFileSync(
  config,
  JSON.stringify({
    main: basename(bundle),
    output: executable,
    executable: process.execPath,
    disableExperimentalSEAWarning: true,
    assets,
  }),
);
execFileSync(process.execPath, ["--build-sea", config], { cwd: dist, stdio: "inherit" });

if (process.platform === "darwin") {
  execFileSync("codesign", ["--remove-signature", executable]);
  execFileSync("codesign", ["--sign", "-", executable]);
}

rmSync(bundle);
rmSync(worker);
rmSync(config);
rmSync(licensesFile);
