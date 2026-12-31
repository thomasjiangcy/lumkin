import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(import.meta.dirname, "../..");
const texts = join(import.meta.dirname, "licenses");
const server = join(root, "packages/server/src");
const repository = "https://github.com/thomasjiangcy/lumkin/tree/main/packages/server/src";

interface Listed {
  readonly name: string;
  readonly versions: ReadonlyArray<string>;
  readonly paths: ReadonlyArray<string>;
  readonly license: string;
  readonly author?: string;
}

interface Part {
  readonly name: string;
  readonly license: string;
  readonly from: string;
  readonly text: string;
}

const read = (...path: ReadonlyArray<string>) => readFileSync(join(...path), "utf8").trim();

const lgpl2 = join(server, "video/ffmpeg/COPYING.LGPLv2.1");

const standard: Readonly<Record<string, string>> = {
  MIT: join(texts, "MIT.txt"),
  "Apache-2.0": join(texts, "Apache-2.0.txt"),
  "LGPL-2.1": lgpl2,
  "LGPL-2.1-or-later": lgpl2,
  "LGPL-3.0-or-later": join(texts, "LGPL-3.0.txt"),
};

const isLicense = /^(licen[cs]es?|copying|notice|third-?party)/i;

const ownTexts = (folder: string): ReadonlyArray<string> =>
  readdirSync(folder, { withFileTypes: true })
    .filter(({ name }) => isLicense.test(name))
    .flatMap((entry) =>
      entry.isDirectory()
        ? readdirSync(join(folder, entry.name)).map((name) => read(folder, entry.name, name))
        : [read(folder, entry.name)],
    );

const standardText = ({ name, license, author }: Listed) => {
  const file = standard[license];

  if (file === undefined) {
    throw new Error(`${name} has no license text, and "${license}" isn't in ${texts}`);
  }
  return [`Copyright (c) ${author ?? `the authors of ${name}`}`, read(file)];
};

const sourceOf = (folder: string): string | undefined => {
  const { repository } = JSON.parse(read(folder, "package.json"));
  const url: string | undefined = typeof repository === "string" ? repository : repository?.url;

  const onGitHub = /^(?:.*github\.com[/:]|github:)?([\w-]+\/[\w.-]+?)(?:\.git)?$/.exec(url ?? "");

  return onGitHub === null ? url : `https://github.com/${onGitHub[1]}`;
};

const packages = (): ReadonlyArray<Part> => {
  const listed: Readonly<Record<string, ReadonlyArray<Listed>>> = JSON.parse(
    execFileSync("pnpm", ["--recursive", "licenses", "list", "--prod", "--json"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 ** 2,
    }),
  );

  return Object.values(listed)
    .flat()
    .flatMap((each) =>
      each.paths.map((folder, index) => {
        const own = ownTexts(folder);
        const about = each.name.startsWith("@img/sharp-libvips") ? [read(folder, "README.md")] : [];

        return {
          name: `${each.name} ${each.versions[index]}`,
          license: each.license === "Unknown" ? "its own terms" : each.license,
          from: sourceOf(folder) ?? `https://www.npmjs.com/package/${each.name}`,
          text: [...about, ...(own.length === 0 ? standardText(each) : own)].join("\n\n"),
        };
      }),
    );
};

const others = (): ReadonlyArray<Part> => {
  const versionIn = (script: string) => /^version=(.+)$/m.exec(read(server, script))?.[1];
  const ffmpeg = versionIn("video/ffmpeg/build.sh");
  const passt = versionIn("sealed/passt/build.sh");

  return [
    {
      name: `Node.js ${process.versions.node}`,
      license: "MIT, and others",
      from: `https://github.com/nodejs/node/tree/v${process.versions.node}`,
      text: read(dirname(process.execPath), "../LICENSE"),
    },
    {
      name: `FFmpeg ${ffmpeg}`,
      license: "LGPL-2.1-or-later",
      from: `https://ffmpeg.org/releases/ffmpeg-${ffmpeg}.tar.xz, built by ${repository}/video/ffmpeg`,
      text: read(lgpl2),
    },
    ...(process.platform === "linux"
      ? [
          {
            name: `passt ${passt}`,
            license: "GPL-2.0-or-later and BSD-3-Clause",
            from: `https://passt.top/passt/snapshot/passt-${passt}.tar.gz, changed and built by ${repository}/sealed/passt`,
            text: ["GPL-2.0-or-later.txt", "BSD-3-Clause.txt"]
              .map((name) => read(server, "sealed/passt", name))
              .join("\n\n"),
          },
        ]
      : []),
  ];
};

const line = "=".repeat(80);

export const licenses = () => {
  const byText = Map.groupBy([...others(), ...packages()], ({ text }) => text);
  const sections = [...byText].map(([text, parts]) =>
    [
      line,
      ...parts.map(({ name, license, from }) => `${name} (${license})\n  ${from}`),
      line,
      "",
      text,
    ].join("\n"),
  );

  const own = ["Lumkin", read(root, "LICENSE")];
  const included = ["Lumkin includes these works, each under its own license.", ...sections];

  return `${[...own, ...included].join("\n\n")}\n`;
};
