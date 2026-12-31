import { DateTime, Schema } from "effect";

import type { About, Kind, Query } from "#documents/services.ts";

const google = (kind: string) => `application/vnd.google-apps.${kind}`;
const office = (kind: string) => `application/vnd.openxmlformats-officedocument.${kind}`;

export const types = {
  document: google("document"),
  spreadsheet: google("spreadsheet"),
  presentation: google("presentation"),
  folder: google("folder"),
  shortcut: google("shortcut"),
};

const typesOf: Record<
  "document" | "spreadsheet" | "presentation" | "pdf" | "folder",
  ReadonlyArray<string>
> = {
  document: [types.document, office("wordprocessingml.document"), "application/msword"],
  spreadsheet: [types.spreadsheet, office("spreadsheetml.sheet"), "application/vnd.ms-excel"],
  presentation: [
    types.presentation,
    office("presentationml.presentation"),
    "application/vnd.ms-powerpoint",
  ],
  pdf: ["application/pdf"],
  folder: [types.folder],
};

const media = ["image", "video", "audio"] as const;

const kindOf = (type: string): Kind => {
  for (const kind of ["document", "spreadsheet", "presentation", "pdf", "folder"] as const) {
    if (typesOf[kind].includes(type)) {
      return kind;
    }
  }
  return media.find((kind) => type.startsWith(`${kind}/`)) ?? "other";
};

export const fields =
  "id,name,mimeType,modifiedTime,webViewLink,size,owners(displayName,me),shortcutDetails(targetId,targetMimeType)";

export const fieldsOfOne = `${fields},exportLinks`;

export const DriveFile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  modifiedTime: Schema.optionalKey(Schema.String),
  webViewLink: Schema.optionalKey(Schema.String),
  size: Schema.optionalKey(Schema.String),
  exportLinks: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  owners: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        displayName: Schema.optionalKey(Schema.String),
        me: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
  shortcutDetails: Schema.optionalKey(
    Schema.Struct({
      targetId: Schema.String,
      targetMimeType: Schema.optionalKey(Schema.String),
    }),
  ),
});

export type DriveFile = typeof DriveFile.Type;

export const aboutOf = (file: DriveFile): About => {
  const [owner] = file.owners ?? [];

  return {
    id: file.shortcutDetails?.targetId ?? file.id,
    name: file.name,
    kind: kindOf(file.shortcutDetails?.targetMimeType ?? file.mimeType),
    at: Date.parse(file.modifiedTime ?? "") || 0,
    owner: owner?.me === true ? undefined : owner?.displayName,
    link: file.webViewLink,
  };
};

const quoted = (text: string) => `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

const wordsIn = (text: string) => text.match(/"[^"]+"|[^\s"]+/gu) ?? [];

const kindIs = (kind: NonNullable<Query["kind"]>) =>
  kind === "image" || kind === "video" || kind === "audio"
    ? `mimeType contains ${quoted(`${kind}/`)}`
    : `(${typesOf[kind].map((type) => `mimeType = ${quoted(type)}`).join(" or ")})`;

const time = (at: number) => quoted(DateTime.formatIso(DateTime.makeUnsafe(at)));

export const toQuery = (query: Query) =>
  [
    "trashed = false",
    ...wordsIn(query.text ?? "").map((word) => `fullText contains ${quoted(word)}`),
    ...wordsIn(query.name ?? "").map((word) => `name contains ${quoted(word.replaceAll('"', ""))}`),
    ...(query.kind === undefined ? [] : [kindIs(query.kind)]),
    ...(query.folder === undefined ? [] : [`${quoted(query.folder)} in parents`]),
    ...(query.sharedWithOwner === undefined ? [] : [`sharedWithMe = ${query.sharedWithOwner}`]),
    ...(query.since === undefined ? [] : [`modifiedTime >= ${time(query.since)}`]),
    ...(query.until === undefined ? [] : [`modifiedTime < ${time(query.until)}`]),
  ].join(" and ");

const linkTo =
  /^https:\/\/(?:docs|drive|sheets|slides)\.google\.com\/(?:[^?#]*\/(?:d|folders)\/([\w-]+)|[^#]*[?&]id=([\w-]+))/u;

export const idInLink = (link: string) => {
  const [, inPath, inQuery] = linkTo.exec(link.trim()) ?? [];

  return inPath ?? inQuery;
};
