import { Option, Schema } from "effect";

import type { RelayRefusal } from "@lumkin/api/relay.ts";

const largest = 32 * 1024;

export const bodyOf = async <S extends Schema.Codec<unknown, unknown>>(
  schema: S,
  request: Request,
) =>
  Number(request.headers.get("content-length") ?? Infinity) > largest
    ? Option.none<S["Type"]>()
    : Schema.decodeUnknownOption(Schema.fromJsonString(schema))(await request.text());

const statuses = {
  unreadable: 400,
  "old-challenge": 403,
  "not-genuine": 403,
  gone: 410,
  refused: 422,
  "too-many": 429,
  unavailable: 503,
} as const;

const waits: { readonly [reason: string]: string } = { "too-many": "60", unavailable: "900" };

export const refusal = (reason: (typeof RelayRefusal.Type)["reason"]) => {
  const wait = waits[reason];

  return Response.json(
    { reason } satisfies typeof RelayRefusal.Type,
    wait === undefined
      ? { status: statuses[reason] }
      : { status: statuses[reason], headers: { "retry-after": wait } },
  );
};
