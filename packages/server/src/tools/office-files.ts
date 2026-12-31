import { extname } from "node:path";

import { Duration, Effect, Option, Schema, Stream } from "effect";

import { Environment, run } from "#environment/environment.ts";
import { formatPage, readPage } from "./pages.ts";
import { sheetsScript } from "./sheets-script.ts";
import { ToolFailed } from "./tool.ts";

const takes = Duration.minutes(2);
const longestReason = 300;
const unknownFormat = 21;
const notInstalled = 127;

const kinds = [
  { format: "docx", old: ".doc", endings: [".docx", ".docm", ".dotx"] },
  { format: "xlsx", old: ".xls", endings: [".xlsx", ".xlsm", ".xltx"] },
  { format: "pptx", old: ".ppt", endings: [".pptx", ".pptm", ".potx"] },
] as const;

const zipped = [0x50, 0x4b, 0x03, 0x04];
const compound = [0xd0, 0xcf, 0x11, 0xe0];

const startsWith = (head: Uint8Array, bytes: ReadonlyArray<number>) =>
  bytes.every((byte, index) => head[index] === byte);

type OfficeFile = {
  readonly path: string;
  readonly format: (typeof kinds)[number]["format"];
  readonly made: "now" | "before-2007" | "locked";
};

export const officeFile = (
  path: string,
  head: Option.Option<Uint8Array>,
): OfficeFile | undefined => {
  const start = Option.getOrElse(head, () => new Uint8Array());
  const ending = extname(path).toLowerCase();
  const kind = kinds.find(({ old, endings }) =>
    [old, ...endings].some((each: string) => each === ending),
  );

  if (kind === undefined) {
    return undefined;
  }
  const { format, old } = kind;

  return startsWith(start, zipped)
    ? { path, format, made: "now" }
    : startsWith(start, compound)
      ? { path, format, made: ending === old ? "before-2007" : "locked" }
      : undefined;
};

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

const toMarkdown = (format: string, file: string) =>
  `pandoc --sandbox --standalone --wrap=none --track-changes=all --from ${format} --to gfm-tex_math_dollars -- ${file}`;

const throughLibreOffice = ({ path, format }: OfficeFile) =>
  [
    "made=$(mktemp -d)",
    `trap 'rm -rf "$made"' EXIT`,
    `cp -- ${quoted(path)} "$made/old"`,
    `soffice --headless "-env:UserInstallation=file://$made/profile" --convert-to ${format} --outdir "$made" "$made/old" >&2`,
    toMarkdown(format, `"$made/old.${format}"`),
  ].join(" && ");

const whyNot = (path: string, exitCode: number | undefined, timedOut: boolean, said: string) => {
  if (timedOut) {
    return `${path} took too long to open.`;
  }
  switch (exitCode) {
    case notInstalled:
      return "The programs that open Word, Excel and PowerPoint files aren't installed here.";
    case unknownFormat:
      return "The pandoc installed here is too old for this file. It takes 3.8.3 or newer.";
    default:
      return `Couldn't open ${path}. ${said.trim()}`;
  }
};

const textFrom = (env: typeof Environment.Service, path: string, command: string) => {
  const decoder = new TextDecoder();
  let said = "";

  return env.exec(command, { timeout: takes }).pipe(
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
                new ToolFailed({ message: whyNot(path, output.exitCode, output.timedOut, said) }),
              );
      }
    }),
    Stream.decodeText,
  );
};

const Workbook = Schema.fromJsonString(
  Schema.Struct({
    sheets: Schema.Array(Schema.Struct({ name: Schema.String, rows: Schema.Int })),
    withoutResult: Schema.Int,
  }),
);
type Workbook = typeof Workbook.Type;

const lookInside = ({ path }: OfficeFile) =>
  run(`python3 -I -c ${quoted(sheetsScript)} ${quoted(path)}`, { timeout: takes }).pipe(
    Effect.flatMap(({ stdout }) => Schema.decodeUnknownEffect(Workbook)(stdout)),
    Effect.option,
  );

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;

const aboutSheets = ({ sheets, withoutResult }: Workbook) => [
  `[${count(sheets.length, "sheet")}: ${sheets.map(({ name, rows }) => `${name} (${count(rows, "row")})`).join(", ")}. These are values, not formulas; openpyxl shows the formulas.]`,
  ...(withoutResult === 0
    ? []
    : [
        `[${count(withoutResult, "formula")} had no saved result. LibreOffice worked them out here, but openpyxl will find them empty until you save the file again with soffice --headless --convert-to xlsx --outdir.]`,
      ]),
];

const aboutPages =
  "[Pictures are only marked. To see the pages as they look, make a PDF with soffice --headless --convert-to pdf, and read that.]";
const aboutOldSheets =
  "[These are values, not formulas. To use openpyxl on this, first make it an .xlsx with soffice --headless --convert-to xlsx.]";

const dontReadOn = (next: number) =>
  `[There are more rows. To add up, count, filter or search them, use openpyxl in a script instead of reading on: it gets every row at once. Only to see the rows themselves, read on from offset ${next}.]`;

export const readOffice = Effect.fnUntraced(function* (
  file: OfficeFile,
  lines: { readonly offset?: number; readonly limit?: number },
) {
  const { path, format, made } = file;

  if (made === "locked") {
    return yield* new ToolFailed({
      message: `${path} is locked with a password. Ask for a copy without one.`,
    });
  }
  const env = yield* Environment;
  const isSheet = format === "xlsx";
  const workbook = isSheet && made === "now" ? yield* lookInside(file) : Option.none<Workbook>();
  const unfinished = Option.exists(workbook, ({ withoutResult }) => withoutResult > 0);
  const command =
    made === "before-2007" || unfinished
      ? throughLibreOffice(file)
      : toMarkdown(format, quoted(path));
  const page = yield* readPage(textFrom(env, path, command), lines);
  const about = !isSheet
    ? [aboutPages]
    : made === "before-2007"
      ? [aboutOldSheets]
      : Option.match(workbook, { onNone: () => [], onSome: aboutSheets });

  return [
    ...(lines.offset === undefined ? about : []),
    isSheet
      ? formatPage({ ...page, next: undefined }, lines.offset)
      : formatPage(page, lines.offset),
    ...(isSheet && page.next !== undefined ? [dontReadOn(page.next)] : []),
  ].join("\n");
});
