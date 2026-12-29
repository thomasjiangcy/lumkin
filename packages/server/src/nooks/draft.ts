import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

import { Effect, Result, Schema } from "effect";

import { dataDirectory } from "#data-directory.ts";
import { Member, memberFolder } from "#member/member.ts";
import type { Files } from "./check.ts";

const samplesFile = "samples.json";
const notPart = new Set([samplesFile, ".DS_Store"]);

const Samples = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ name: Schema.String, input: Schema.Json })),
);

export const draftIn = (memberFolder: string, nookId: string) =>
  join(memberFolder, "nooks", nookId);

export const draftFolder = (nookId: string) =>
  Effect.map(Member, ({ folder }) => draftIn(folder, nookId));

const attachments = "attachments";

export const startDraft = Effect.fn("nooks.startDraft")(function* (
  nookId: string,
  files: Files,
  { keepAttachments }: { readonly keepAttachments: boolean } = { keepAttachments: false },
) {
  const folder = yield* draftFolder(nookId);

  yield* Effect.promise(async () => {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const name of await readdir(folder)) {
      if (name !== attachments || !keepAttachments) {
        await rm(join(folder, name), { recursive: true, force: true });
      }
    }
    for (const [path, text] of Object.entries(files)) {
      const file = join(folder, path);

      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }
  });
});

export const removeDraft = Effect.fn("nooks.removeDraft")(function* (
  memberId: string,
  nookId: string,
) {
  const folder = draftIn(memberFolder(yield* dataDirectory, memberId), nookId);

  yield* Effect.promise(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));
});

export const isDraftEmpty = Effect.fn("nooks.isDraftEmpty")(function* (nookId: string) {
  const folder = yield* draftFolder(nookId);
  const names = yield* Effect.promise(() => readdir(folder).catch(() => []));

  return names.every((name) => notPart.has(name) || name === attachments);
});

const read = async (folder: string) => {
  const found = await readdir(folder, { recursive: true, withFileTypes: true });
  const paths = found.flatMap((entry) =>
    entry.isFile() ? [relative(folder, join(entry.parentPath, entry.name))] : [],
  );
  const texts = await Promise.all(
    paths.map(
      async (path) =>
        [path.split(sep).join("/"), await readFile(join(folder, path), "utf8")] as const,
    ),
  );

  return new Map(texts);
};

export const readDraft = Effect.fn("nooks.readDraft")(function* (nookId: string) {
  const folder = yield* draftFolder(nookId);
  const all = yield* Effect.promise(() => read(folder));
  const files: Files = Object.fromEntries(
    [...all].filter(([path]) => !notPart.has(path) && !path.startsWith(`${attachments}/`)),
  );
  const samples = Schema.decodeUnknownResult(Samples)(all.get(samplesFile) ?? "[]");

  return {
    files,
    samples: Result.mapError(
      samples,
      () =>
        `${samplesFile} should be a list of calls, like [{ "name": "addItem", "input": { "title": "Bread" } }].`,
    ),
  };
});

export const pageOf = (files: Files) =>
  createHash("sha256")
    .update(JSON.stringify(["page.tsx", "page.css", "look.json"].map((path) => files[path] ?? "")))
    .digest("hex");
