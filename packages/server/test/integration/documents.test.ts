import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema } from "effect";

import { howToAllow } from "#connections/connectors.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { everything } from "#google/permissions.ts";
import { render } from "#prompt/sections.ts";
import { codemode, scriptTools } from "#tools/codemode.ts";
import { readDocumentTool } from "#tools/documents.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./connections/google-api.ts";
import {
  type GoogleDriveApi,
  type Kept,
  startGoogleDrive,
} from "./connections/google-drive-api.ts";
import { ForScripts, main, NewDatabase, Servers } from "./new-database.ts";

const inChat = { readOnly: false, changes: "asked-for" } as const;
const returnAddress = "http://localhost/connections/google/finish";
const ana = "ana@example.com";
const bo = "bo@example.com";
const reads = "https://www.googleapis.com/auth/drive.readonly";
const google = (kind: string) => `application/vnd.google-apps.${kind}`;

const many = Array.from({ length: 250 }, (_, row) => [`Item ${row + 1}`, String(row + 1)]);

const longest = Array.from({ length: 3000 }, (_, day) => `Day ${day + 1} of the album.`).join("\n");

const files: ReadonlyArray<Kept> = [
  {
    id: "trip",
    account: ana,
    name: "Japan trip",
    mimeType: google("document"),
    modifiedTime: "2026-12-20T10:00:00Z",
    text: "# Japan\n\nWe land in Osaka.",
    folder: "travel",
    comments: [
      {
        author: { displayName: "Cy Tan" },
        content: "Or Tokyo?",
        createdTime: "2026-12-21T10:00:00Z",
        quotedFileContent: { value: "Osaka" },
        replies: [
          {
            author: { displayName: "Ana" },
            content: "Osaka is cheaper.",
            createdTime: "2026-12-21T11:00:00Z",
          },
        ],
      },
    ],
  },
  {
    id: "budget",
    account: ana,
    name: "Ana's budget",
    mimeType: google("spreadsheet"),
    modifiedTime: "2026-12-22T10:00:00Z",
    sheets: { "My budget": many, Notes: [["Save more"]], Empty: [] },
  },
  {
    id: "travel",
    account: ana,
    name: "Travel",
    mimeType: google("folder"),
    modifiedTime: "2026-12-01T10:00:00Z",
  },
  {
    id: "talk",
    account: ana,
    name: "Talk",
    mimeType: google("presentation"),
    modifiedTime: "2026-11-01T10:00:00Z",
    text: "Welcome",
  },
  {
    id: "lease",
    account: ana,
    name: "Lease.pdf",
    mimeType: "application/pdf",
    modifiedTime: "2026-10-01T10:00:00Z",
    text: "%PDF-1.7 lease",
    owner: "Cy Tan",
  },
  {
    id: "film",
    account: ana,
    name: "Film.mov",
    mimeType: "video/quicktime",
    modifiedTime: "2026-09-01T10:00:00Z",
    size: 200 * 1024 * 1024,
  },
  {
    id: "to-trip",
    account: ana,
    name: "Shortcut to the trip",
    mimeType: google("shortcut"),
    modifiedTime: "2026-08-01T10:00:00Z",
    target: "trip",
  },
  {
    id: "album",
    account: ana,
    name: "Album",
    mimeType: google("document"),
    modifiedTime: "2026-07-05T10:00:00Z",
    text: `# Album\n\n![][image1]\n\n${longest}\n\nThe end.\n\n[image1]: <data:image/png;base64,${"iVBORw0KGgo".repeat(9000)}>\n`,
  },
  {
    id: "photos",
    account: ana,
    name: "Photos",
    mimeType: google("document"),
    modifiedTime: "2026-07-04T10:00:00Z",
    text: "Just the words.",
    tooLargeToConvert: "markdown",
  },
  {
    id: "huge",
    account: ana,
    name: "Huge",
    mimeType: google("document"),
    modifiedTime: "2026-07-03T10:00:00Z",
    text: "Never seen.",
    tooLargeToConvert: "everything",
  },
  {
    id: "endless",
    account: ana,
    name: "Endless.bin",
    mimeType: "application/zip",
    modifiedTime: "2026-07-02T10:00:00Z",
    size: 400 * 1024 ** 2,
    sizeUnknown: true,
  },
  {
    id: "video",
    account: ana,
    name: "Party.mov",
    mimeType: "video/quicktime",
    modifiedTime: "2026-07-01T10:00:00Z",
    size: 60 * 1024 ** 2,
  },
  {
    id: "tickets",
    account: bo,
    name: "Tickets",
    mimeType: "text/plain",
    modifiedTime: "2026-12-21T10:00:00Z",
    text: "Two for Osaka.",
  },
];

const signInAs = Effect.fnUntraced(function* (
  email: string,
  already: ReadonlyArray<string> = [...everything, reads],
) {
  const { signIn, finish } = yield* Google;

  yield* finish(yield* consent((yield* signIn(returnAddress)).url, email, { already }));
});

const withDrive = <A, E, R>(test: (drive: GoogleDriveApi) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { url } = yield* startGoogleApi(returnAddress);
    const drive = yield* startGoogleDrive(url, files);

    return yield* Effect.flatMap(GoogleSetup, ({ saveClient }) =>
      saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
    ).pipe(
      Effect.andThen(test(drive)),
      Effect.provide(
        Layer.merge(Servers, ForScripts).pipe(
          Layer.provideMerge(
            Layer.fresh(Google.layer).pipe(
              Layer.provideMerge(googleSetupAt(url, undefined, undefined, drive.url)),
            ),
          ),
          Layer.provideMerge(NewDatabase),
        ),
      ),
    );
  }).pipe(Effect.scoped);

const run = (code: string) => codemode(inChat).run({ code }, { threadId: main, callId: "call_0" });

const returned = (code: string) =>
  Effect.map(run(`return JSON.stringify(await ${code})`), (content) =>
    Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Any))(
      content[0]?.type === "text" ? content[0].text.replace("[Returned]\n", "") : "",
    ),
  );

const refusal = (code: string) =>
  Effect.map(Effect.flip(run(`return await ${code}`)), (error) =>
    error._tag === "ToolFailed"
      ? error.message.replace(/^\[The script failed: Error: (.*)\]$/su, "$1")
      : error._tag,
  );

const namesFrom = (args: string) =>
  Effect.map(returned(`documents.search(${args})`), ({ files }) =>
    files.map(({ name }: { readonly name: string }) => name),
  );

it.live("searches every account at once, by what a file says, its name, kind, folder and day", () =>
  withDrive(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* signInAs(bo);

      expect(
        yield* returned('documents.search({ kind: "document", after: "2026-12-01" })'),
      ).toEqual({
        files: [
          {
            id: "ana@example.com/trip",
            account: ana,
            name: "Japan trip",
            kind: "document",
            changed: "2026-12-20T10:00:00.000+00:00",
            link: "https://drive.google.com/file/d/trip/view",
          },
        ],
      });
      expect(yield* namesFrom("{ limit: 2 }")).toEqual(["Ana's budget", "Tickets", "Japan trip"]);
      expect(yield* namesFrom('{ text: "osaka" }')).toEqual(["Japan trip", "Tickets"]);
      expect(yield* namesFrom(`{ text: '"land in Osaka"' }`)).toEqual(["Japan trip"]);
      expect(yield* namesFrom(`{ name: "ana's bud" }`)).toEqual(["Ana's budget"]);
      expect(yield* namesFrom('{ folder: "ana@example.com/travel" }')).toEqual(["Japan trip"]);
      expect(yield* namesFrom('{ kind: "video", after: "2026-08-01" }')).toEqual(["Film.mov"]);
      expect(yield* namesFrom('{ after: "2026-12-21", before: "2026-12-22" }')).toEqual([
        "Tickets",
      ]);
      expect(yield* returned("documents.search({ shared: true })")).toMatchObject({
        files: [{ name: "Lease.pdf", kind: "pdf", owner: "Cy Tan" }],
      });
    }),
  ),
);

it.live("goes on from where a search stopped", () =>
  withDrive((drive) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      drive.pageSize = 4;

      const first = yield* returned(
        "documents.search({ before: '2026-12-31', after: '2026-08-01' })",
      );
      const second = yield* returned(
        `documents.search({ before: '2026-12-31', after: '2026-08-01', next: ${JSON.stringify(first.next)} })`,
      );

      expect(first.files).toHaveLength(4);
      expect(second.files).toHaveLength(3);
      expect(second.next).toBeUndefined();
    }),
  ),
);

it.live("reads a document with its comments, from its id, a link or a shortcut to it", () =>
  withDrive(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* signInAs(bo);
      const text = "# Japan\n\nWe land in Osaka.";

      expect(
        yield* returned('documents.read({ file: "ana@example.com/trip", comments: true })'),
      ).toMatchObject({
        name: "Japan trip",
        text,
        comments: [
          {
            from: "Cy Tan",
            about: "Osaka",
            text: "Or Tokyo?",
            resolved: false,
            replies: [{ from: "Ana", text: "Osaka is cheaper." }],
          },
        ],
      });
      expect(
        yield* returned(
          'documents.read({ file: "https://docs.google.com/document/d/trip/edit?tab=t.0" })',
        ),
      ).toMatchObject({ account: ana, text });
      expect(yield* returned('documents.read({ file: "ana@example.com/to-trip" })')).toMatchObject({
        id: "ana@example.com/trip",
        text,
      });
      expect(yield* returned('documents.read({ file: "ana@example.com/talk" })')).toMatchObject({
        text: "Welcome",
      });
    }),
  ),
);

it.live("reads every sheet of a spreadsheet, and says when one goes on", () =>
  withDrive(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const { sheets } = yield* returned('documents.read({ file: "ana@example.com/budget" })');

      expect(sheets).toEqual([
        { name: "My budget", rows: many.slice(0, 200), more: true },
        { name: "Notes", rows: [["Save more"]] },
        { name: "Empty", rows: [] },
      ]);
      expect(
        yield* returned(
          `documents.read({ file: "ana@example.com/budget", range: "'My budget'!201:400" })`,
        ),
      ).toMatchObject({ sheets: [{ name: "My budget", rows: many.slice(200) }] });
    }),
  ),
);

it.live("gets the files themselves, and says why one can't be read or got", () =>
  withDrive(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);

      expect(
        yield* returned(
          'documents.fetch({ files: ["ana@example.com/lease", "ana@example.com/trip", "ana@example.com/budget"] })',
        ),
      ).toMatchObject([
        { name: "Lease.pdf", type: "application/pdf", path: expect.any(String) },
        { name: "Japan trip.pdf", type: "application/pdf", path: expect.any(String) },
        { name: "Ana's budget.xlsx", path: expect.any(String) },
      ]);
      expect(
        yield* returned('documents.fetch({ files: ["ana@example.com/trip"], as: "office" })'),
      ).toMatchObject([{ name: "Japan trip.docx" }]);
      expect(yield* refusal('documents.read({ file: "ana@example.com/lease" })')).toContain(
        "Get the file itself with documents.fetch",
      );
      expect(yield* refusal('documents.read({ file: "ana@example.com/travel" })')).toContain(
        "is a folder",
      );
      expect(yield* refusal('documents.read({ file: "ana@example.com/gone" })')).toContain(
        "isn't there any more",
      );
      expect(yield* refusal('documents.fetch({ files: ["ana@example.com/film"] })')).toContain(
        "too large",
      );
    }),
  ),
);

it.live("says how to be let in, and what to do while Drive is off", () =>
  withDrive((drive) =>
    Effect.gen(function* () {
      yield* signInAs(ana, everything);

      expect(render(yield* scriptTools({ ...inChat }))).toContain(
        "documents works with these accounts, for what's in brackets: ana@example.com (nothing allowed yet).",
      );
      expect(yield* refusal("documents.search({})")).toContain(howToAllow);
      expect(drive.asked).toEqual([]);

      yield* signInAs(ana);
      expect(render(yield* scriptTools({ ...inChat }))).toContain("ana@example.com (read files)");
      drive.on = false;
      expect(yield* refusal("documents.search({})")).toContain(
        "Google Drive is off for this Lumkin. Ask for read_files",
      );
    }),
  ),
);

const asked = (file: string) =>
  Effect.map(
    readDocumentTool.run({ file, comments: true }, { threadId: main, callId: "call_0" }),
    (content) => (Array.isArray(content) && content[0]?.type === "text" ? content[0].text : ""),
  );

it.live("gives the text line by line, with pictures only marked", () =>
  withDrive(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const [about, , heading, , picture, , ...rest] = (yield* asked(
        "ana@example.com/album",
      )).split("\n");

      expect(about).toMatch(/^\{"id":"ana@example\.com\/album".*\}$/);
      expect([heading, picture]).toEqual(["# Album", "[picture 1]"]);
      expect(rest.join("\n")).toBe(`${longest}\n\nThe end.`);
      expect((yield* asked("ana@example.com/trip")).split("\n")[1]).toMatch(
        /^\{"comment":\{"from":"Cy Tan"/,
      );
      expect((yield* asked("ana@example.com/budget")).split("\n").slice(1, 5)).toEqual([
        "",
        '{"sheet":{"name":"My budget","more":true}}',
        '["Item 1","1"]',
        '["Item 2","2"]',
      ]);
    }),
  ),
);

it.live("finds another way when a document is too large for Google to convert", () =>
  withDrive(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const link = "The owner can open it: https://drive.google.com/file/d/huge/view";

      expect(yield* returned('documents.read({ file: "ana@example.com/photos" })')).toMatchObject({
        text: "Just the words.",
      });
      expect(
        yield* returned('documents.fetch({ files: ["ana@example.com/photos"] })'),
      ).toMatchObject([{ name: "Photos.pdf", type: "application/pdf", path: expect.any(String) }]);
      expect(yield* refusal('documents.read({ file: "ana@example.com/huge" })')).toContain(link);
      expect(yield* refusal('documents.fetch({ files: ["ana@example.com/huge"] })')).toContain(
        link,
      );
    }),
  ),
);

it.live("stops at 100 MB when Google doesn't say how large a file is", () =>
  withDrive((drive) =>
    Effect.gen(function* () {
      yield* signInAs(ana);

      expect(yield* refusal('documents.fetch({ files: ["ana@example.com/endless"] })')).toContain(
        "over 100 MB",
      );
      expect(drive.sent).toBeLessThan(200 * 1024 ** 2);
    }),
  ),
);
