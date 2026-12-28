import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { build } from "esbuild";
import * as lucide from "lucide";

const here = import.meta.dirname;
const dist = join(here, "dist");
const types = join(dist, "types");

const kebab = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/([a-zA-Z])(\d)/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();

const icons = Object.fromEntries(
  Object.entries(lucide.icons).map(([name, shapes]) => [kebab(name), shapes]),
);

const fonts = [
  "@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2",
  "@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
  "@fontsource-variable/fredoka/files/fredoka-latin-wght-normal.woff2",
  "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2",
  "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  "@fontsource-variable/newsreader/files/newsreader-latin-wght-normal.woff2",
  "@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2",
  "@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2",
  "@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2",
  "@fontsource/young-serif/files/young-serif-latin-400-normal.woff2",
];

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "fonts"), { recursive: true });

await build({
  entryPoints: [join(here, "src/open.tsx")],
  bundle: true,
  minify: true,
  format: "iife",
  globalName: "Nook",
  target: ["es2022", "safari17", "chrome120"],
  jsx: "automatic",
  jsxImportSource: "preact",
  outfile: join(dist, "parts.js"),
  logLevel: "warning",
});
await build({
  entryPoints: [join(here, "src/preview.ts"), join(here, "src/measure.ts")],
  bundle: true,
  minify: true,
  format: "iife",
  target: "chrome159",
  outdir: dist,
  logLevel: "warning",
});
await build({
  entryPoints: [join(here, "src/seal.js")],
  minify: true,
  tsconfigRaw: {},
  target: ["es2022", "safari17", "chrome120"],
  outfile: join(dist, "seal.js"),
  logLevel: "warning",
});
await build({
  entryPoints: [join(here, "src/base.css")],
  minify: true,
  target: ["safari17.5", "chrome123"],
  outfile: join(dist, "base.css"),
  logLevel: "warning",
});

writeFileSync(join(dist, "icons.json"), JSON.stringify(icons));

for (const font of fonts) {
  const [scope = "", family = "", , file = ""] = font.split("/");
  const from = join(here, "node_modules", scope, family);

  cpSync(join(here, "node_modules", font), join(dist, "fonts", file));
  cpSync(join(from, "LICENSE"), join(dist, "fonts", `${family}-license.txt`));
}

const preact = join(here, "node_modules/preact");

cpSync(join(here, "authoring"), types, { recursive: true });
writeFileSync(
  join(types, "icons.d.ts"),
  `type IconName = ${Object.keys(icons)
    .map((name) => JSON.stringify(name))
    .join(" | ")};\n`,
);
for (const file of ["package.json", "src", "hooks", "jsx-runtime"]) {
  cpSync(join(preact, file), join(types, "node_modules/preact", file), {
    recursive: true,
    dereference: true,
    filter: (path) => /\.d\.ts$|package\.json$/.test(path) || !/\.\w+$/.test(path),
  });
}
