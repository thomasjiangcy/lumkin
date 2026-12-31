import { Effect, Schema, Stream } from "effect";
import { HttpClientRequest, HttpIncomingMessage } from "effect/http";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { type DocumentService, DocumentsFailed, type Page } from "#documents/services.ts";
import { upTo } from "#files/uploads.ts";
import type { NotThere } from "./api.ts";
import { askDrive, streamFromDrive } from "./drive-api.ts";
import {
  aboutOf,
  DriveFile,
  fields,
  fieldsOfOne,
  idInLink,
  toQuery,
  types,
} from "./drive-files.ts";
import { documentPermissions } from "./permissions.ts";
import { withPicturesMarked } from "./pictures.ts";
import { readSheets } from "./sheets.ts";

const megabyte = 1024 ** 2;
const largestText = 10 * megabyte;
const largestFile = 100 * megabyte;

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

const failed = (message: string) => new DocumentsFailed({ message });

const opening = ({ webViewLink }: DriveFile) =>
  webViewLink === undefined ? "" : ` The owner can open it: ${webViewLink}`;

const tooLarge = (file: DriveFile) =>
  failed(
    `"${file.name}" is over ${largestFile / megabyte} MB, too large for Lumkin to get.${opening(file)}`,
  );

const tooLargeToRead = ({ name }: DriveFile) =>
  failed(
    `"${name}" has more than ${largestText / megabyte} MB of text, too much to read at once. Get the file itself with documents.fetch in a script.`,
  );

const tooLargeToConvert = (file: DriveFile) =>
  failed(`"${file.name}" is too large for Google to convert.${opening(file)}`);

const textOf = (contents: Stream.Stream<Uint8Array, DocumentsFailed>) =>
  contents.pipe(
    Stream.decodeText,
    Stream.mkString,
    Effect.map((text) => ({ kind: "text" as const, text })),
  );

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
    get(
      account,
      `/${encodeURIComponent(id)}`,
      { fields: fieldsOfOne, supportsAllDrives: true },
      DriveFile,
    );

  const find = Effect.fnUntraced(function* (account: string, id: string) {
    const file = yield* fileAt(account, id);

    return file.shortcutDetails === undefined
      ? file
      : yield* fileAt(account, file.shortcutDetails.targetId);
  });

  const converted = (account: string, file: DriveFile, mimeType: string) =>
    streamFromDrive(account, at(`/${encodeURIComponent(file.id)}/export`, { mimeType })).pipe(
      Effect.map(({ contents }) => contents),
    );

  const throughLink = Effect.fnUntraced(function* (
    account: string,
    file: DriveFile,
    mimeType: string,
  ) {
    const link = file.exportLinks?.[mimeType];
    const { type, contents } = yield* link === undefined
      ? tooLargeToConvert(file)
      : Effect.mapError(streamFromDrive(account, HttpClientRequest.get(link)), () =>
          tooLargeToConvert(file),
        );

    return type.startsWith(mimeType)
      ? upTo(largestFile, contents, () => tooLarge(file))
      : yield* tooLargeToConvert(file);
  });

  const download = Effect.fnUntraced(function* (
    account: string,
    file: DriveFile,
    largest: number,
    refuse: () => DocumentsFailed,
  ) {
    if (Number(file.size ?? 0) > largest) {
      return yield* refuse();
    }
    const { contents } = yield* streamFromDrive(
      account,
      at(`/${encodeURIComponent(file.id)}`, { alt: "media", supportsAllDrives: true }),
    );

    return upTo(largest, contents, refuse);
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
    const plain = Effect.flatMap(converted(account, file, "text/plain"), textOf);

    if (file.mimeType === types.document) {
      return yield* converted(account, file, "text/markdown").pipe(
        Effect.flatMap(textOf),
        Effect.map(({ kind, text }) => ({ kind, text: withPicturesMarked(text) })),
        Effect.catchTag("TooLargeToConvert", () => plain),
      );
    }
    if (file.mimeType === types.presentation) {
      return yield* plain;
    }
    return isText(file.mimeType)
      ? yield* Effect.flatMap(
          download(account, file, largestText, () => tooLargeToRead(file)),
          textOf,
        )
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

        return {
          about: aboutOf(file),
          contents: yield* Effect.catchTag(
            contentsOf(account, file, range),
            "TooLargeToConvert",
            () => tooLargeToConvert(file),
          ),
        };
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
          const contents = yield* Effect.catchTag(
            converted(account, file, type),
            "TooLargeToConvert",
            () => throughLink(account, file, type),
          );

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
          contents: yield* Effect.catchTag(
            download(account, file, largestFile, () => tooLarge(file)),
            "TooLargeToConvert",
            () => tooLarge(file),
          ),
        };
      },
      Effect.catchTag("NotThere", gone),
      Effect.provideContext(context),
    ),
  } satisfies DocumentService;
});
