import { diff } from "node:util";

import { Effect, Schema } from "effect";

import { readAll, writeAll } from "#environment/environment.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const largest = 10_000_000;
const addedLine = -1;
const removedLine = 1;

type Edit = { readonly oldText: string; readonly newText: string };
type Replacement = { readonly index: number; readonly length: number; readonly newText: string };
type Matched = Replacement & { readonly edit: number };

const toLF = (text: string) => text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

const loosely = (text: string) =>
  text
    .normalize("NFKC")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[  -   　]/g, " ");

const find = (content: string, oldText: string) => {
  const exact = content.indexOf(oldText);

  if (exact !== -1) {
    return { index: exact, length: oldText.length, loose: false };
  }

  const looseText = loosely(oldText);
  const loose = loosely(content).indexOf(looseText);

  return loose === -1 ? undefined : { index: loose, length: looseText.length, loose: true };
};

const occurrences = (content: string, oldText: string) =>
  loosely(content).split(loosely(oldText)).length - 1;

const which = (edit: number, edits: number, one: string, many: string) =>
  edits === 1 ? one : many.replace("#", `edits[${edit}]`);

const replace = (content: string, replacements: ReadonlyArray<Replacement>, offset = 0) =>
  replacements.reduceRight(
    (result, { index, length, newText }) =>
      result.slice(0, index - offset) + newText + result.slice(index - offset + length),
    content,
  );

const lineSpans = (content: string) => {
  let offset = 0;

  return (content.match(/[^\n]*\n|[^\n]+/g) ?? []).map((line) => {
    const span = { start: offset, end: offset + line.length };
    offset = span.end;
    return span;
  });
};

const at = <A>(items: ReadonlyArray<A>, index: number) => {
  const item = items[index];
  if (item === undefined) {
    throw new Error("A replacement is outside the file.");
  }
  return item;
};

const wholeLines = (
  content: string,
  base: string,
  replacements: ReadonlyArray<Replacement>,
): ReadonlyArray<Replacement> => {
  const lines = lineSpans(content);
  const baseLines = lineSpans(base);

  if (lines.length !== baseLines.length) {
    throw new Error("Cannot keep the unchanged lines, since the file's lines didn't match up.");
  }

  const groups: Array<{ start: number; end: number; replacements: Array<Replacement> }> = [];

  for (const replacement of replacements) {
    const start = baseLines.findIndex(
      (line) => replacement.index >= line.start && replacement.index < line.end,
    );
    let end = start;
    while (
      end < baseLines.length &&
      at(baseLines, end).end < replacement.index + replacement.length
    ) {
      end++;
    }
    if (start === -1 || end >= baseLines.length) {
      throw new Error("A replacement is outside the file.");
    }

    const group = groups.at(-1);
    if (group !== undefined && start < group.end) {
      group.end = Math.max(group.end, end + 1);
      group.replacements.push(replacement);
    } else {
      groups.push({ start, end: end + 1, replacements: [replacement] });
    }
  }

  return groups.map((group) => {
    const from = at(baseLines, group.start).start;
    const index = at(lines, group.start).start;

    return {
      index,
      length: at(lines, group.end - 1).end - index,
      newText: replace(
        base.slice(from, at(baseLines, group.end - 1).end),
        group.replacements,
        from,
      ),
    };
  });
};

const apply = (path: string, content: string, edits: ReadonlyArray<Edit>) => {
  const normalized = edits.map(({ oldText, newText }) => ({
    oldText: toLF(oldText),
    newText: toLF(newText),
  }));
  const count = normalized.length;

  normalized.forEach(({ oldText }, edit) => {
    if (oldText === "") {
      throw new Error(
        which(
          edit,
          count,
          `oldText must not be empty in ${path}.`,
          `#.oldText must not be empty in ${path}.`,
        ),
      );
    }
  });

  const loose = normalized.some(({ oldText }) => find(content, oldText)?.loose === true);
  const base = loose ? loosely(content) : content;

  const matched: Array<Matched> = normalized.map(({ oldText, newText }, edit) => {
    const found = find(base, oldText);
    if (found === undefined) {
      throw new Error(
        which(
          edit,
          count,
          `Could not find the exact text in ${path}. The old text must match exactly including all whitespace and newlines.`,
          `Could not find # in ${path}. The oldText must match exactly including all whitespace and newlines.`,
        ),
      );
    }
    const times = occurrences(base, oldText);
    if (times > 1) {
      throw new Error(
        which(
          edit,
          count,
          `Found ${times} occurrences of the text in ${path}. The text must be unique. Please provide more context to make it unique.`,
          `Found ${times} occurrences of # in ${path}. Each oldText must be unique. Please provide more context to make it unique.`,
        ),
      );
    }
    return { edit, index: found.index, length: found.length, newText };
  });

  matched.sort((a, b) => a.index - b.index);
  matched.forEach((current, position) => {
    const previous = matched[position - 1];
    if (previous !== undefined && previous.index + previous.length > current.index) {
      throw new Error(
        `edits[${previous.edit}] and edits[${current.edit}] overlap in ${path}. Merge them into one edit or target disjoint regions.`,
      );
    }
  });

  const replacements = loose ? wholeLines(content, base, matched) : matched;
  const changed = replace(content, replacements);

  if (changed === content) {
    throw new Error(
      count === 1
        ? `No changes made to ${path}. The replacement produced identical content. This might indicate an issue with special characters or the text not existing as expected.`
        : `No changes made to ${path}. The replacements produced identical content.`,
    );
  }

  return { changed, replacements };
};

const linesIn = (text: string) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));

const changedLines = (content: string, replacements: ReadonlyArray<Replacement>) => {
  const changes = wholeLines(content, content, replacements).flatMap(
    ({ index, length, newText }) => {
      const end = index + length;
      const joinsNext = newText !== "" && !newText.endsWith("\n") && end < content.length;
      const next = joinsNext ? content.slice(end).split("\n", 1).join("") : "";

      return diff(
        linesIn(content.slice(index, end) + (joinsNext ? `${next}\n` : "")),
        linesIn(newText + next),
      );
    },
  );

  return {
    added: changes.filter(([change]) => change === addedLine).length,
    removed: changes.filter(([change]) => change === removedLine).length,
  };
};

const endingAt = (content: string, offset: number) => {
  let lineFeed = content.indexOf("\n", offset);
  if (lineFeed === -1) {
    lineFeed = content.lastIndexOf("\n", offset);
  }
  if (lineFeed === -1) {
    return content.includes("\r") ? "\r" : "\n";
  }
  return content[lineFeed - 1] === "\r" ? "\r\n" : "\n";
};

const keepingEndings = (original: string, replacements: ReadonlyArray<Replacement>) => {
  let crlfBefore = 0;
  let nextCrlf = original.indexOf("\r\n");
  const toOriginal = (offset: number) => {
    while (nextCrlf !== -1 && nextCrlf - crlfBefore < offset) {
      crlfBefore++;
      nextCrlf = original.indexOf("\r\n", nextCrlf + 2);
    }
    return offset + crlfBefore;
  };

  const parts: Array<string> = [];
  let endsWithCr = false;
  const push = (part: string) => {
    if (part === "") {
      return;
    }
    if (endsWithCr && part.startsWith("\n")) {
      parts.push("\n");
    }
    parts.push(part);
    endsWithCr = part.endsWith("\r");
  };

  let position = 0;
  for (const { index, length, newText } of replacements) {
    const start = toOriginal(index);
    push(original.slice(position, start));
    const ending = endingAt(original, start);
    push(ending === "\n" ? newText : newText.replaceAll("\n", ending));
    position = toOriginal(index + length);
  }
  push(original.slice(position));

  return parts.join("");
};

export const editFile = makeTool({
  name: "workspace__edit",
  description:
    "Edits a text file by replacing exact text. Each edits[].oldText must match one place in the file as it was before this call, and no two may overlap. Put all the changes to one file in one call. If two changes are close together, make them one edit, but don't include large unchanged parts just to join distant changes.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({ description: "Relative to the working folder, or absolute." }),
    edits: Schema.Array(
      Schema.Struct({
        oldText: Schema.String.annotate({
          description: "The exact text to replace. Short, but enough to be found only once.",
        }),
        newText: Schema.String,
      }),
    ).check(Schema.isMinLength(1)),
  }),
  replay: "unsafe",
  run: ({ path, edits }) =>
    Effect.gen(function* () {
      const bytes = yield* readAll(path, { maxBytes: largest }).pipe(
        Effect.mapError(
          ({ reason, message }) =>
            new ToolFailed({
              message: reason === "NotFound" ? `${path} doesn't exist.` : message,
            }),
        ),
      );

      const decoded = yield* Effect.try({
        try: () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
        catch: () => new ToolFailed({ message: `${path} isn't a text file.` }),
      });
      if (decoded.includes("\u0000")) {
        return yield* new ToolFailed({ message: `${path} isn't a text file.` });
      }

      const bom = decoded.startsWith("﻿") ? "﻿" : "";
      const original = decoded.slice(bom.length);
      const content = toLF(original);

      const { changed, replacements } = yield* Effect.try({
        try: () => apply(path, content, edits),
        catch: (error) =>
          new ToolFailed({ message: error instanceof Error ? error.message : String(error) }),
      });

      const written =
        bom + (original === content ? changed : keepingEndings(original, replacements));

      yield* writeAll(path, new TextEncoder().encode(written)).pipe(
        Effect.mapError(({ message }) => new ToolFailed({ message })),
      );

      return {
        content: text(
          `Replaced ${edits.length} ${edits.length === 1 ? "block" : "blocks"} in ${path}.`,
        ),
        file: { path, ...changedLines(content, replacements) },
      };
    }),
});
