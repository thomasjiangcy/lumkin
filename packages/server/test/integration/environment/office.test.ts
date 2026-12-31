import { tmpdir } from "node:os";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { beforeAll, expect, it } from "@effect/vitest";
import {
  ConfigProvider,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Scope,
  Stream,
} from "effect";

import { Egress } from "#egress/egress.ts";
import { Environment, run, writeAll } from "#environment/environment.ts";
import * as LocalEnvironment from "#environment/local.ts";
import { debian } from "#sealed/debian.ts";
import { gvisor } from "#sealed/gvisor.ts";
import { officePackages, officePrograms } from "#sealed/office.ts";
import { SealedSystem } from "#sealed/system.ts";
import { SealedWorkspaces } from "#sealed/workspaces.ts";
import { isReady } from "#snapshots/image.ts";
import { readSkill, type SkillName } from "#skills/skills.ts";
import { readFile } from "#tools/read-file.ts";
import * as LocalFiles from "#files/local.ts";
import { NewDatabase } from "../new-database.ts";
import { encode } from "./suite.ts";

const timeout = Duration.minutes(2);
const context = { threadId: "thread", callId: "call" };

const read = (path: string, lines: { offset?: number; limit?: number } = {}) =>
  Effect.map(readFile.run({ path, ...lines }, context), (result) => {
    const [part] = "content" in result ? result.content : result;

    return part?.type === "text" ? part.text : "";
  });

const Files = LocalFiles.layer.pipe(Layer.provideMerge(NewDatabase));

const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
const compound = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]);

const WithoutPrograms = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return LocalEnvironment.layerAt(yield* fs.makeTempDirectoryScoped());
}).pipe(
  Layer.unwrap,
  Layer.provide([
    NodeServices.layer,
    ConfigProvider.layer(ConfigProvider.fromUnknown({ PATH: "/usr/bin:/bin", HOME: tmpdir() })),
  ]),
);

it.live("says why it can't open a Word file", () =>
  Effect.gen(function* () {
    yield* writeAll("form.docx", zip);
    yield* writeAll("locked.docx", compound);
    yield* writeAll("notes.docx", encode("Only words\n"));

    expect(yield* Effect.flip(read("form.docx"))).toMatchObject({
      message: "The programs that open Word, Excel and PowerPoint files aren't installed here.",
    });
    expect(yield* Effect.flip(read("locked.docx"))).toMatchObject({
      message: "locked.docx is locked with a password. Ask for a copy without one.",
    });
    expect(yield* Effect.flip(read("missing.docx"))).toMatchObject({
      message: "missing.docx doesn't exist.",
    });
    expect(yield* read("notes.docx")).toBe("Only words");
  }).pipe(Effect.provide([WithoutPrograms, Files])),
);

const makeFiles = `
import datetime, docx, openpyxl
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from PIL import Image
from pptx import Presentation

Image.new("RGB", (20, 10), "orange").save("p.png")
form = docx.Document()
form.add_heading("Trip form", 0)
when = form.add_paragraph("Leaving at")
def change(tag, text, said):
    when._p.append(parse_xml(f'<w:{tag} {nsdecls("w")} w:id="1" w:author="Ana"><w:r><w:{text} xml:space="preserve"> {said}</w:{text}></w:r></w:{tag}>'))
change("del", "delText", "8:00")
change("ins", "t", "7:30")
table = form.add_table(2, 2)
for at, said in enumerate(["Child", "Fee", "Bo", "$25"]):
    table.cell(at // 2, at % 2).text = said
form.add_picture("p.png")
form.add_paragraph("请在三月一日前交回。")
form.save("it's a form.docx")

budget = openpyxl.Workbook()
sheet = budget.active
sheet.title = "March"
sheet.append(["Day", "Cost"])
sheet.append([datetime.date(2026, 3, 1), 10.5])
sheet.append([datetime.date(2026, 3, 2), 21])
sheet["A4"] = "Total"
sheet["B4"] = "=SUM(B2:B3)"
days = budget.create_sheet("Days")
for day in range(5000):
    days.append([f"Day {day}", day])
budget.save("budget.xlsx")

deck = Presentation()
slide = deck.slides.add_slide(deck.slide_layouts[1])
slide.shapes.title.text = "Goals"
slide.placeholders[1].text = "Save more"
slide.notes_slide.notes_text_frame.text = "Mention the holiday"
deck.save("deck.pptx")
`;

const onLinux = () => {
  let system: Layer.Layer<SealedSystem>;

  beforeAll(
    () =>
      Effect.gen(function* () {
        const built = yield* Layer.build(
          SealedSystem.layerFrom(join(tmpdir(), "lumkin-office"), {
            gvisor,
            debian,
            packages: [
              "ca-certificates",
              "curl",
              "libatomic1",
              "poppler-utils",
              "python-is-python3",
              "python3-pip",
              ...officePackages,
            ],
            programs: officePrograms,
          }).pipe(Layer.provide(NodeServices.layer)),
        );
        const { keepReady, images } = Context.get(built, SealedSystem);

        yield* keepReady;
        yield* Stream.runHead(Stream.filter(images, (all) => all.some(isReady)));
        system = Layer.succeedContext(built);
      }).pipe(Scope.provide(Scope.makeUnsafe()), Effect.runPromise),
    300_000,
  );

  const Sealed = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ directory: "/var/tmp" }));

    return Layer.effect(
      Environment,
      Effect.map(SealedWorkspaces, ({ at }) => at(join(folder, "data/people/someone/workspace"))),
    ).pipe(
      Layer.provide(SealedWorkspaces.layerIn(join(folder, "data"), join(folder, "temporary"))),
      Layer.provide([system, Egress.layer, NodeServices.layer]),
    );
  }).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

  it.live("reads Word, Excel and PowerPoint files, new and old", () =>
    Effect.gen(function* () {
      yield* writeAll("make.py", encode(makeFiles));
      expect(yield* run("python3 make.py", { timeout })).toMatchObject({ exitCode: 0 });

      const form = yield* read("it's a form.docx");

      expect(form).toContain("title: Trip form");
      expect(form).toMatch(/class="deletion"[^>]*> 8:00<.*class="insertion"[^>]*> 7:30</);
      expect(form).toMatch(/\| Bo +\| \$25 +\|/);
      expect(form).toContain("请在三月一日前交回。");
      expect(form).toContain("media/image1.png");
      expect(form).toContain("make a PDF with soffice");

      const budget = yield* read("budget.xlsx");

      expect(budget).toMatch(/^\[2 sheets: March \(4 rows\), Days \(5000 rows\)\./);
      expect(budget).toContain("[1 formula had no saved result. LibreOffice worked them out here");
      expect(budget).toMatch(/\| 2026-03-01 +\| 10\.5 +\|/);
      expect(budget).toMatch(/\| Total +\| 31\.5 +\|/);
      expect(budget).toMatch(/use openpyxl in a script instead of reading on.* offset \d+\.\]$/);

      const later = yield* read("budget.xlsx", { offset: 2000, limit: 1 });

      expect(later).toMatch(/^\| Day \d+ +\|[^\n]*\n\[There are more rows\..* offset 2001\.\]$/);

      yield* run("mkdir saved && soffice --headless --convert-to xlsx --outdir saved budget.xlsx", {
        timeout,
      });
      const saved = yield* read("saved/budget.xlsx", { limit: 8 });

      expect(saved).not.toContain("no saved result");
      expect(saved).toMatch(/\| Total +\| 31\.5 +\|/);

      const deck = yield* read("deck.pptx");

      expect(deck).toMatch(/## Goals[\s\S]*Save more[\s\S]*Mention the holiday/);

      const older = "soffice --headless --convert-to";

      expect(
        yield* run(
          `${older} doc "it's a form.docx" && ${older} xls budget.xlsx && ${older} ppt deck.pptx`,
          { timeout },
        ),
      ).toMatchObject({ exitCode: 0 });
      const [doc, xls, ppt] = yield* Effect.all(
        [read("it's a form.doc"), read("budget.xls", { limit: 10 }), read("deck.ppt")],
        { concurrency: 3 },
      );

      expect(doc).toMatch(/\| Bo +\| \$25 +\|/);
      expect(xls).toMatch(/\| Total +\| 31\.5 +\|/);
      expect(ppt).toContain("Save more");
    }).pipe(Effect.provide([Sealed, Files])),
  );

  it.live("makes a PDF that looks right, and says when a file is broken", () =>
    Effect.gen(function* () {
      yield* writeAll("make.py", encode(makeFiles));
      yield* run("python3 make.py", { timeout });
      const { stdout } = yield* run(
        "soffice --headless --convert-to pdf deck.pptx >&2 && pdffonts deck.pdf",
        { timeout },
      );

      expect(stdout).toContain("Carlito");
      yield* run("head -c 5000 deck.pptx > cut.pptx", { timeout });
      expect(yield* Effect.flip(read("cut.pptx"))).toMatchObject({
        message: expect.stringMatching(/^Couldn't open cut\.pptx\. ./),
      });
    }).pipe(Effect.provide([Sealed, Files])),
  );

  const examples = Effect.fnUntraced(function* (skill: SkillName) {
    const codes = [...(yield* readSkill(skill)).matchAll(/^```python\n([\s\S]*?)^```/gm)];

    expect(codes).toHaveLength(2);
    for (const [, code = ""] of codes) {
      yield* writeAll("example.py", encode(code));
      expect(yield* run("python example.py", { timeout })).toMatchObject({ exitCode: 0 });
    }
  });

  it.live("teaches making and changing files with examples that work", () =>
    Effect.gen(function* () {
      yield* examples("word-files");
      const plan = yield* read("plan-changed.docx");

      expect(plan).toContain("for five people");
      expect(plan).toMatch(/class="deletion"[^>]*>8:00<.*class="insertion"[^>]*>7:30</);
      expect(plan).toMatch(/data-author="Lumkin"[^>]*>Is this for the return trip too\?/);

      yield* examples("spreadsheets");
      yield* examples("presentations");
      const deck = yield* read("weekend-changed.pptx");

      expect(deck).toContain("Shall we book it?");
      expect(deck).not.toContain("Food is what we can still bring down");
      yield* run("soffice --headless --convert-to pdf --outdir /tmp/look weekend.pptx", {
        timeout,
      });
      expect(yield* readFile.run({ path: "/tmp/look/weekend.pdf" }, context)).toMatchObject({
        content: [{ type: "text" }, { type: "file", mediaType: "application/pdf" }],
      });
    }).pipe(Effect.provide([Sealed, Files])),
  );

  it.live("saves what formulas come to in a spreadsheet, and says which go wrong", () =>
    Effect.gen(function* () {
      yield* writeAll(
        "sums.py",
        encode(`
import openpyxl
book = openpyxl.Workbook()
sheet = book.active
for row in ([2, "=A1*3"], [0, '=IF(A1>1,"yes","no")'], [5, "=A1/A2"], [7, "=SUMM(A1)"], [1, "=A1>1"]):
    sheet.append(row)
sheet["A1"].number_format = "0.00"
book.save("sums.xlsx")
`),
      );
      yield* run("python sums.py", { timeout });
      const { stdout } = yield* run("calculate-sheet sums.xlsx && calculate-sheet sums.xlsx", {
        timeout,
      });

      expect(stdout.split("Worked out 5 formulas in sums.xlsx")).toHaveLength(3);
      expect(stdout).toContain("Sheet!B3 =A1/A2 gives #DIV/0!");
      expect(stdout).toContain("Sheet!B4 =SUMM(A1) gives #NAME?");
      yield* writeAll(
        "results.py",
        encode(`
import openpyxl
print([cell.value for cell in openpyxl.load_workbook("sums.xlsx", data_only=True).active["B"]])
sheet = openpyxl.load_workbook("sums.xlsx").active
print(sheet["B1"].value, sheet["A1"].number_format)
`),
      );
      expect(yield* run("python results.py", { timeout })).toMatchObject({
        stdout: "[6, 'yes', '#DIV/0!', None, True]\n=A1*3 0.00\n",
      });
      expect(yield* run("calculate-sheet sums.py", { timeout })).toMatchObject({
        exitCode: 1,
        stderr: "sums.py isn't an .xlsx file.\n",
      });
    }).pipe(Effect.provide([Sealed, Files])),
  );
};

if (process.platform === "linux") {
  onLinux();
}
