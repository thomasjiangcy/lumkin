import { extname } from "node:path";

import { Duration, Effect, Option, Stream } from "effect";

import { Environment } from "#environment/environment.ts";
import { ToolFailed } from "./tool.ts";

const takes = Duration.minutes(2);
const longestReason = 300;
const notInstalled = 127;

const pages =
  "[Pictures are only marked. To see the pages as they look, make a PDF with soffice --headless --convert-to pdf, and read that.]";
const values =
  "[These are values, not formulas. For formulas, or to work with many rows, use openpyxl in Python.]";

const kinds = [
  { format: "docx", old: ".doc", endings: [".docx", ".docm", ".dotx"], more: pages },
  { format: "xlsx", old: ".xls", endings: [".xlsx", ".xlsm", ".xltx"], more: values },
  { format: "pptx", old: ".ppt", endings: [".pptx", ".pptm", ".potx"], more: pages },
];

const zipped = [0x50, 0x4b, 0x03, 0x04];
const compound = [0xd0, 0xcf, 0x11, 0xe0];

const startsWith = (head: Uint8Array, bytes: ReadonlyArray<number>) =>
  bytes.every((byte, index) => head[index] === byte);

type OfficeFile = {
  readonly format: string;
  readonly made: "now" | "before-2007" | "locked";
  readonly more: string;
};

export const officeFile = (
  path: string,
  head: Option.Option<Uint8Array>,
): OfficeFile | undefined => {
  const start = Option.getOrElse(head, () => new Uint8Array());
  const ending = extname(path).toLowerCase();
  const kind = kinds.find(({ old, endings }) => ending === old || endings.includes(ending));

  return kind === undefined
    ? undefined
    : startsWith(start, zipped)
      ? { format: kind.format, made: "now", more: kind.more }
      : startsWith(start, compound)
        ? {
            format: kind.format,
            made: ending === kind.old ? "before-2007" : "locked",
            more: kind.more,
          }
        : undefined;
};

const quoted = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;

const toMarkdown = (format: string, file: string) =>
  `pandoc --sandbox --standalone --wrap=none --track-changes=all --from ${format} --to gfm-tex_math_dollars -- ${file}`;

const commandFor = (path: string, { format, made }: OfficeFile) => {
  const file = quoted(path);

  return made === "before-2007"
    ? [
        "made=$(mktemp -d)",
        `trap 'rm -rf "$made"' EXIT`,
        `cp -- ${file} "$made/old"`,
        `soffice --headless "-env:UserInstallation=file://$made/profile" --convert-to ${format} --outdir "$made" "$made/old" >&2`,
        toMarkdown(format, `"$made/old.${format}"`),
      ].join(" && ")
    : toMarkdown(format, file);
};

export const textOf = Effect.fnUntraced(function* (path: string, office: OfficeFile) {
  if (office.made === "locked") {
    return yield* new ToolFailed({
      message: `${path} is locked with a password. Ask for a copy without one.`,
    });
  }
  const env = yield* Environment;
  const decoder = new TextDecoder();
  let said = "";

  return env.exec(commandFor(path, office), { timeout: takes }).pipe(
    Stream.mapError(({ message }) => new ToolFailed({ message })),
    Stream.flatMap((output) => {
      switch (output.type) {
        case "stdout":
          return Stream.succeed(output.bytes);
        case "stderr":
          said = (said + decoder.decode(output.bytes, { stream: true })).slice(-longestReason);

          return Stream.empty;
        case "exit":
          return output.exitCode === 0
            ? Stream.empty
            : Stream.fail(
                new ToolFailed({
                  message: output.timedOut
                    ? `${path} took too long to open.`
                    : output.exitCode === notInstalled
                      ? "The programs that open Word, Excel and PowerPoint files aren't installed here."
                      : `Couldn't open ${path}. ${said.trim()}`,
                }),
              );
      }
    }),
    Stream.decodeText,
  );
});
