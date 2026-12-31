import { Effect, Schema } from "effect";
import { HttpClientRequest, HttpIncomingMessage } from "effect/http";

import { GoogleSetup } from "#connections/google-setup.ts";
import type { Sheet } from "#documents/services.ts";
import { askDrive } from "./drive-api.ts";

const rowsAtFirst = 200;

const Spreadsheet = Schema.Struct({
  sheets: Schema.Array(
    Schema.Struct({
      properties: Schema.Struct({
        title: Schema.String,
        hidden: Schema.optionalKey(Schema.Boolean),
        gridProperties: Schema.optionalKey(
          Schema.Struct({ rowCount: Schema.optionalKey(Schema.Int) }),
        ),
      }),
    }),
  ),
});

const Values = Schema.Struct({
  range: Schema.String,
  values: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
});

const ManyValues = Schema.Struct({ valueRanges: Schema.optionalKey(Schema.Array(Values)) });

const quoted = (title: string) => `'${title.replaceAll("'", "''")}'`;

const titleIn = (range: string) => {
  const title = range.slice(0, range.lastIndexOf("!"));

  return title.startsWith("'") ? title.slice(1, -1).replaceAll("''", "'") : title;
};

const get = Effect.fnUntraced(function* <A, I>(
  account: string,
  path: string,
  schema: Schema.Codec<A, I>,
  urlParams?: HttpClientRequest.Options.NoUrl["urlParams"],
) {
  const { urls } = yield* GoogleSetup;

  return yield* askDrive(
    account,
    HttpClientRequest.get(`${urls.sheets}/spreadsheets/${path}`, { urlParams }),
    HttpIncomingMessage.schemaBodyJson(schema),
  );
});

export const readSheets = Effect.fn("google.readSheets")(function* (
  account: string,
  id: string,
  range: string | undefined,
): Effect.fn.Return<
  ReadonlyArray<Sheet>,
  Effect.Error<ReturnType<typeof get>>,
  Effect.Services<ReturnType<typeof get>>
> {
  const at = encodeURIComponent(id);

  if (range !== undefined) {
    const found = yield* get(account, `${at}/values/${encodeURIComponent(range)}`, Values);

    return [{ name: titleIn(found.range), hidden: false, rows: found.values ?? [], more: false }];
  }
  const { sheets } = yield* get(account, at, Spreadsheet, {
    fields: "sheets.properties(title,hidden,gridProperties.rowCount)",
  });
  const grids = sheets.flatMap(({ properties: { title, hidden = false, gridProperties } }) =>
    gridProperties?.rowCount === undefined
      ? []
      : [{ title, hidden, rowCount: gridProperties.rowCount }],
  );

  if (grids.length === 0) {
    return [];
  }
  const { valueRanges = [] } = yield* get(account, `${at}/values:batchGet`, ManyValues, {
    ranges: grids.map(
      ({ title, rowCount }) => `${quoted(title)}!1:${Math.min(rowCount, rowsAtFirst + 1)}`,
    ),
  });

  return grids.map(({ title, hidden }, index) => {
    const rows = valueRanges[index]?.values ?? [];

    return {
      name: title,
      hidden,
      rows: rows.slice(0, rowsAtFirst),
      more: rows.length > rowsAtFirst,
    };
  });
});
