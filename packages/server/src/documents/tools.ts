import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";

import { filesPerMessage } from "@lumkin/api";
import { define, type DefinedTool, describe, optional } from "#codemode/define.ts";
import { CallFailed } from "#codemode/run.ts";
import {
  accountsWith,
  dayIn,
  idIn,
  paging,
  Rest,
  usualLimit,
  written,
} from "#connections/accounts.ts";
import { ownersZone } from "#settings.ts";
import { ScriptFiles } from "#tools/script-files.ts";
import {
  type About,
  type Account,
  type Comment,
  type Contents,
  DocumentServices,
  kinds,
  permissionWords,
} from "./services.ts";

const { connected, allowed, locate, inEach } = accountsWith({
  services: DocumentServices,
  permissionWords,
  noneConnected:
    "No account with documents is connected. The owner can connect one with settings__connect.",
  idsFrom: "search",
});

export const documentAccounts: Effect.Effect<
  ReadonlyArray<Account>,
  never,
  DocumentServices
> = connected;

export type DocumentTool = DefinedTool<DocumentServices | ScriptFiles | SqlClient.SqlClient>;

const failed = (message: string) => new CallFailed({ message });

const aboutFields = {
  id: Schema.String,
  account: Schema.String,
  name: Schema.String,
  kind: Schema.Literals([...kinds, "other"]),
  changed: Schema.String,
  owner: optional(Schema.String),
  link: optional(describe("Opens it. Give it to the owner when you mention the file")),
};

const shown = (account: string, { id, name, kind, at, owner, link }: About, zone: string) => ({
  id: idIn(account, id),
  account,
  name,
  kind,
  changed: written(at, zone),
  ...(owner === undefined ? {} : { owner }),
  ...(link === undefined ? {} : { link }),
});

const findFile = Effect.fnUntraced(function* <A, E extends { readonly message: string }, R>(
  file: string,
  look: (found: Effect.Success<ReturnType<typeof locate>>) => Effect.Effect<A, E, R>,
) {
  const all = yield* connected;
  const linked = all.flatMap((each) => {
    const id = each.service.idIn(file);

    return id === undefined ? [] : [{ ...each, id }];
  });
  const [first, ...rest] = linked;

  if (first === undefined) {
    return yield* look(yield* locate(file, "read_files"));
  }
  const readable = linked.filter(({ permissions }) => permissions.includes("read_files"));

  if (readable.length === 0) {
    yield* allowed(first, "read_files");
  }
  return rest.length === 0
    ? yield* look(first)
    : yield* Effect.firstSuccessOf(readable.map((each) => look(each)));
});

const fileInput = describe("Its id, from search, or a link to it");

const contentsShown = (name: string, contents: Contents) => {
  switch (contents.kind) {
    case "text":
      return Effect.succeed({ text: contents.text });
    case "sheets":
      return Effect.succeed({
        sheets: contents.sheets.map(({ name, hidden, rows, more }) => ({
          name,
          rows,
          ...(hidden ? { hidden } : {}),
          ...(more ? { more } : {}),
        })),
      });
    case "unreadable":
      return contents.type === "folder"
        ? failed(`"${name}" is a folder. Search with folder to see what's in it.`)
        : failed(
            `"${name}" can't be read as text: it's ${contents.type}. Get the file itself with documents.fetch in a script.`,
          );
  }
};

const commentShown = (zone: string) => (comment: Comment) => ({
  from: comment.from,
  date: written(comment.at, zone),
  ...(comment.about === undefined ? {} : { about: comment.about }),
  text: comment.text,
  resolved: comment.resolved,
  replies: comment.replies.map(({ from, at, text }) => ({ from, date: written(at, zone), text })),
});

export const searchDocuments = define({
  name: "search",
  readOnly: true,
  description:
    "Finds the owner's files that match every filter, in all accounts at once: documents, spreadsheets, presentations, PDFs, photos and anything else they keep there, and what others shared with them. Best match first with text, otherwise last changed first. What's in the bin is left out.",
  input: Schema.Struct({
    text: optional(
      describe('Words anywhere in the file or its name. Put an exact phrase in "quotes"'),
    ),
    name: optional(describe("Words in its name. The start of a word is enough")),
    kind: optional(Schema.Literals(kinds)),
    folder: optional(describe("Only what's directly in this folder, by its id")),
    shared: optional(
      Schema.Boolean.annotate({ description: "Only what others shared with the owner" }),
    ),
    after: optional(describe("Changed from this day on, like 2026-12-24")),
    before: optional(describe("Changed before this day")),
    ...paging,
  }),
  output: Schema.Struct({
    files: Schema.Array(Schema.Struct(aboutFields)),
    ...Rest,
  }),
  run: Effect.fn("documents.search")(function* (args) {
    const zone = yield* Effect.orDie(ownersZone);
    const folder = args.folder === undefined ? undefined : yield* locate(args.folder, "read_files");
    const query = {
      text: args.text,
      name: args.name,
      kind: args.kind,
      folder: folder?.id,
      sharedWithOwner: args.shared,
      since: yield* dayIn(args.after, zone),
      until: yield* dayIn(args.before, zone),
    };
    const { found, rest } = yield* inEach(
      folder === undefined ? args : { accounts: [folder.account], ...args },
      (connected, after) =>
        Effect.andThen(
          allowed(connected, "read_files"),
          connected.service.search(connected.account, {
            query,
            limit: args.limit ?? usualLimit,
            after,
          }),
        ),
    );
    const ordered =
      args.text === undefined ? found.toSorted((one, other) => other.each.at - one.each.at) : found;

    return { files: ordered.map(({ account, each }) => shown(account, each, zone)), ...rest };
  }),
});

export const readDocument = define({
  name: "read",
  readOnly: true,
  description:
    "Reads a file: a document's or presentation's text, or a spreadsheet's cells, every sheet of it. A picture is only marked, like [picture 2]; to see it, get the document with documents.fetch in a script. Give range for only some cells, or for the rest of a sheet that has more.",
  input: Schema.Struct({
    file: fileInput,
    range: optional(describe("Only in a spreadsheet, like Budget!A1:F50 or 'My budget'!201:400")),
    comments: optional(Schema.Boolean.annotate({ description: "Also get the comments on it" })),
  }),
  output: Schema.Struct({
    ...aboutFields,
    text: optional(Schema.String),
    sheets: optional(
      Schema.Array(
        Schema.Struct({
          name: Schema.String,
          rows: Schema.Array(Schema.Array(Schema.String)),
          hidden: optional(Schema.Boolean),
          more: optional(
            Schema.Boolean.annotate({
              description: "There are more rows. Ask for them with range",
            }),
          ),
        }),
      ),
    ),
    comments: optional(
      Schema.Array(
        Schema.Struct({
          from: Schema.String,
          date: Schema.String,
          about: optional(describe("The part of the file it's on")),
          text: Schema.String,
          resolved: Schema.Boolean,
          replies: Schema.Array(
            Schema.Struct({ from: Schema.String, date: Schema.String, text: Schema.String }),
          ),
        }),
      ),
    ),
  }),
  run: Effect.fn("documents.read")(function* ({ file, range, comments = false }) {
    const zone = yield* Effect.orDie(ownersZone);

    return yield* findFile(file, ({ account, service, id }) =>
      Effect.gen(function* () {
        const { about, contents } = yield* service.read(account, id, range);

        return {
          ...shown(account, about, zone),
          ...(yield* contentsShown(about.name, contents)),
          ...(comments
            ? {
                comments: (yield* service.comments(account, about.id)).map(commentShown(zone)),
              }
            : {}),
        };
      }),
    );
  }),
});

export const documentTools: ReadonlyArray<DocumentTool> = [
  searchDocuments,
  readDocument,
  define({
    name: "fetch",
    readOnly: true,
    description:
      "Gets the files themselves: saves them in the workspace, and shows them to you with the script's result. Use it for what read can't show, such as PDFs, photos, and how a document or presentation looks.",
    input: Schema.Struct({
      files: Schema.NonEmptyArray(Schema.String)
        .check(Schema.isMaxLength(filesPerMessage))
        .annotate({ description: "Their ids, from search, or links to them" }),
      as: optional(
        Schema.Literals(["pdf", "office"]).annotate({
          description:
            "For documents, spreadsheets and presentations made online: a PDF, or a Word, Excel or PowerPoint file. Unless given, a spreadsheet is an Excel file and the rest are PDFs",
        }),
      ),
    }),
    output: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        type: Schema.String,
        path: optional(Schema.String),
        problem: optional(describe("Why it isn't in the workspace")),
      }),
    ),
    run: Effect.fn("documents.fetch")(function* ({ files, as }) {
      const added = yield* ScriptFiles;

      return yield* Effect.forEach(files, (file) =>
        added.add(findFile(file, ({ account, service, id }) => service.file(account, id, as))),
      );
    }),
  }),
];
