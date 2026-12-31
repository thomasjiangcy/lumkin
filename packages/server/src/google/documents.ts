import { Effect, Schema } from "effect";
import { HttpClientRequest, type HttpClientResponse, HttpIncomingMessage } from "effect/http";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { type DocumentService, DocumentsFailed, type Page } from "#documents/services.ts";
import type { NotThere } from "./api.ts";
import { askDrive } from "./drive-api.ts";
import { aboutOf, DriveFile, fields, idInLink, toQuery, types } from "./drive-files.ts";
import { documentPermissions } from "./permissions.ts";
import { readSheets } from "./sheets.ts";

const largestText = 10 * 1024 * 1024;
const largestFile = 100 * 1024 * 1024;

const Files = Schema.Struct({
  files: Schema.optionalKey(Schema.Array(DriveFile)),
  nextPageToken: Schema.optionalKey(Schema.String),
});

const Person = Schema.optionalKey(
  Schema.Struct({ displayName: Schema.optionalKey(Schema.String) }),
);
const Written = {
  author: Person,
  content: Schema.optionalKey(Schema.String),
  createdTime: Schema.String,
};
const Comments = Schema.Struct({
  comments: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...Written,
        resolved: Schema.optionalKey(Schema.Boolean),
        quotedFileContent: Schema.optionalKey(
          Schema.Struct({ value: Schema.optionalKey(Schema.String) }),
        ),
        replies: Schema.optionalKey(Schema.Array(Schema.Struct(Written))),
      }),
    ),
  ),
  nextPageToken: Schema.optionalKey(Schema.String),
});
type Comments = typeof Comments.Type;

const written = "author(displayName),content,createdTime";
const commentFields = `nextPageToken,comments(${written},resolved,quotedFileContent(value),replies(${written}))`;

const office = (kind: string) => `application/vnd.openxmlformats-officedocument.${kind}`;

const pdf = { type: "application/pdf", ending: ".pdf" };
const exported = new Map([
  [types.document, { type: office("wordprocessingml.document"), ending: ".docx" }],
  [types.spreadsheet, { type: office("spreadsheetml.sheet"), ending: ".xlsx" }],
  [types.presentation, { type: office("presentationml.presentation"), ending: ".pptx" }],
]);

const isText = (type: string) =>
  type.startsWith("text/") || type === "application/json" || type === "application/xml";

const bytes = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.map(response.arrayBuffer, (buffer) => new Uint8Array(buffer));

const failed = (message: string) => new DocumentsFailed({ message });

const gone = () => failed("That file isn't there any more, or this account can't open it.");

const spokenBy = ({ author, content = "", createdTime }: Schema.Struct.Type<typeof Written>) => ({
  from: author?.displayName ?? "",
  at: Date.parse(createdTime) || 0,
  text: content,
});

export const googleDocuments = Effect.gen(function* () {
  const google = yield* Google;
  const context = yield* Effect.context<Google | GoogleSetup>();
  const { urls } = yield* GoogleSetup;

  const at = (path: string, urlParams: HttpClientRequest.Options.NoUrl["urlParams"]) =>
    HttpClientRequest.get(`${urls.drive}/files${path}`, { urlParams });

  const get = <A, I>(
    account: string,
    path: string,
    urlParams: HttpClientRequest.Options.NoUrl["urlParams"],
    schema: Schema.Codec<A, I>,
  ) => askDrive(account, at(path, urlParams), HttpIncomingMessage.schemaBodyJson(schema));

  const fileAt = (account: string, id: string) =>
    get(account, `/${encodeURIComponent(id)}`, { fields, supportsAllDrives: true }, DriveFile);

  const find = Effect.fnUntraced(function* (account: string, id: string) {
    const file = yield* fileAt(account, id);

    return file.shortcutDetails === undefined
      ? file
      : yield* fileAt(account, file.shortcutDetails.targetId);
  });

  const exportAs = (account: string, id: string, mimeType: string) =>
    askDrive(account, at(`/${encodeURIComponent(id)}/export`, { mimeType }), bytes);

  const download = (account: string, { id, name, size }: DriveFile, largest: number) =>
    Number(size ?? 0) > largest
      ? failed(`"${name}" is too large to get: over ${largest / 1024 / 1024} MB.`)
      : askDrive(
          account,
          at(`/${encodeURIComponent(id)}`, { alt: "media", supportsAllDrives: true }),
          bytes,
        );

  const asText = (contents: Uint8Array) => ({
    kind: "text" as const,
    text: new TextDecoder().decode(contents),
  });

  const contentsOf = Effect.fnUntraced(function* (
    account: string,
    file: DriveFile,
    range: string | undefined,
  ) {
    if (file.mimeType === types.spreadsheet) {
      return { kind: "sheets" as const, sheets: yield* readSheets(account, file.id, range) };
    }
    if (range !== undefined) {
      return yield* failed(`"${file.name}" isn't an online spreadsheet, so it has no ranges.`);
    }
    if (file.mimeType === types.document) {
      return asText(yield* exportAs(account, file.id, "text/markdown"));
    }
    if (file.mimeType === types.presentation) {
      return asText(yield* exportAs(account, file.id, "text/plain"));
    }
    return isText(file.mimeType)
      ? asText(yield* download(account, file, largestText))
      : {
          kind: "unreadable" as const,
          type: file.mimeType === types.folder ? "folder" : file.mimeType,
        };
  });

  const commentsFrom = (
    account: string,
    id: string,
    after?: string,
  ): Effect.Effect<
    NonNullable<Comments["comments"]>,
    DocumentsFailed | NotThere,
    Google | GoogleSetup
  > =>
    Effect.gen(function* () {
      const { comments = [], nextPageToken } = yield* get(
        account,
        `/${encodeURIComponent(id)}/comments`,
        {
          fields: commentFields,
          pageSize: 100,
          ...(after === undefined ? {} : { pageToken: after }),
        },
        Comments,
      );

      return nextPageToken === undefined
        ? comments
        : [...comments, ...(yield* commentsFrom(account, id, nextPageToken))];
    });

  return {
    accounts: Effect.flatMap(
      google.accounts,
      Effect.forEach((account) =>
        Effect.map(google.scopes(account), (scopes) => ({
          account,
          permissions: documentPermissions(scopes),
        })),
      ),
    ).pipe(Effect.orDie),
    idIn: idInLink,
    search: Effect.fn("drive.search")(
      function* (account: string, { query, limit, after }: Page) {
        const { files = [], nextPageToken: next } = yield* get(
          account,
          "",
          {
            q: toQuery(query),
            pageSize: limit,
            fields: `nextPageToken,files(${fields})`,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true,
            ...(query.text === undefined ? { orderBy: "modifiedTime desc" } : {}),
            ...(after === undefined ? {} : { pageToken: after }),
          },
          Files,
        );

        return { found: files.map(aboutOf), next };
      },
      Effect.catchTag("NotThere", gone),
      Effect.provideContext(context),
    ),
    read: Effect.fn("drive.read")(
      function* (account: string, id: string, range: string | undefined) {
        const file = yield* find(account, id);

        return { about: aboutOf(file), contents: yield* contentsOf(account, file, range) };
      },
      Effect.catchTag("NotThere", gone),
      Effect.provideContext(context),
    ),
    comments: Effect.fn("drive.comments")(
      function* (account: string, id: string) {
        return (yield* commentsFrom(account, id)).map((comment) => ({
          ...spokenBy(comment),
          about: comment.quotedFileContent?.value,
          resolved: comment.resolved ?? false,
          replies: (comment.replies ?? []).map(spokenBy),
        }));
      },
      Effect.catchTag("NotThere", gone),
      Effect.provideContext(context),
    ),
    file: Effect.fn("drive.file")(
      function* (account: string, id: string, as: "pdf" | "office" | undefined) {
        const file = yield* find(account, id);
        const inOffice = exported.get(file.mimeType);

        if (inOffice !== undefined) {
          const wanted = as ?? (file.mimeType === types.spreadsheet ? "office" : "pdf");
          const { type, ending } = wanted === "pdf" ? pdf : inOffice;
          const contents = yield* exportAs(account, file.id, type);

          return { name: `${file.name}${ending}`, type, contents };
        }
        if (file.mimeType.startsWith("application/vnd.google-apps.")) {
          return yield* failed(
            file.mimeType === types.folder
              ? `"${file.name}" is a folder. Search with folder to see what's in it.`
              : `"${file.name}" only opens at Google, so there's no file to get.`,
          );
        }
        return {
          name: file.name,
          type: file.mimeType,
          contents: yield* download(account, file, largestFile),
        };
      },
      Effect.catchTag("NotThere", gone),
      Effect.provideContext(context),
    ),
  } satisfies DocumentService;
});
