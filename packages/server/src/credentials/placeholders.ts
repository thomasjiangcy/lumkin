import { Redacted } from "effect";
import { Headers, HttpClientRequest } from "effect/http";

import type { Handler } from "#egress/rules.ts";

export const placeholderFor = (variable: string) => `lumkin-${variable}-placeholder`;

const basic = /^basic +(\S+)$/i;

export const swapping = (variable: string, value: Redacted.Redacted<string>): Handler => {
  const swap = (text: string) =>
    text.replaceAll(placeholderFor(variable), () => Redacted.value(value));

  const inHeader = (header: string) => {
    const encoded = basic.exec(header)?.[1];

    return encoded === undefined
      ? swap(header)
      : `Basic ${Buffer.from(swap(Buffer.from(encoded, "base64").toString("latin1")), "latin1").toString("base64")}`;
  };

  return (request, next) =>
    next(
      request.method === "TRACE"
        ? request
        : HttpClientRequest.setHeaders(
            request,
            Headers.fromRecordUnsafe(
              Object.fromEntries(
                Object.entries(request.headers).map(([name, header]) => [name, inHeader(header)]),
              ),
            ),
          ),
    );
};
