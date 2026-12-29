import { createHash } from "node:crypto";

import { Effect } from "effect";

import type { WordsToShare } from "@lumkin/api/held.ts";
import { rowsAbout, type Row } from "#calendar/rows.ts";
import { readEmail } from "#email/tools.ts";
import { visibleTo } from "#notes/notes.ts";

export type Source = (typeof WordsToShare.Type)["from"][number];

const versionOf = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const whatItSays = ({
  title,
  starts,
  ends,
  timeZone,
  recurrence,
  status,
  place,
  notes,
  originalStart,
  response,
}: Row) => ({
  title,
  starts,
  ends,
  timeZone,
  recurrence,
  status,
  place,
  notes,
  originalStart,
  response,
});

export const sourceNow = Effect.fn("sharing.sourceNow")(function* ({
  kind,
  id,
}: Pick<Source, "kind" | "id">) {
  switch (kind) {
    case "note": {
      const [note, another] = (yield* visibleTo(null, "all")).filter(
        (each) => !each.replaced && !each.note.ended && each.note.id.startsWith(id),
      );

      return note === undefined || another !== undefined
        ? undefined
        : { kind, id: note.note.id, version: "" };
    }
    case "event": {
      const rows = (yield* rowsAbout([id])).filter(({ deletedAt }) => deletedAt === null);

      return rows.some((row) => row.id === id)
        ? {
            kind,
            id,
            version: versionOf(
              rows.map(whatItSays).toSorted((a, b) => a.starts.localeCompare(b.starts)),
            ),
          }
        : undefined;
    }
    case "email": {
      const { messages } = yield* readEmail.run({ thread: id });

      return messages.length === 0
        ? undefined
        : { kind, id, version: versionOf(messages.map((message) => message.id)) };
    }
  }
});

export const isSame = (a: Pick<Source, "kind" | "id">, b: Pick<Source, "kind" | "id">) =>
  a.kind === b.kind && a.id === b.id;
