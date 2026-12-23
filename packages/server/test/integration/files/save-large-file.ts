import { Effect, Redacted, Stream } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { s3 } from "#files/s3.ts";

const [, , url = "", keyId = "", key = "", pieces = ""] = process.argv;
const mostUsed = () => process.resourceUsage().maxRSS * 1024;
const before = mostUsed();

const { size, read } = await Effect.gen(function* () {
  const store = yield* s3(
    { url, name: "family", region: "us-east-1", keyId, key: Redacted.make(key) },
    "files",
  );
  const { hash, size } = yield* store.put(
    Stream.range(1, Number(pieces)).pipe(
      Stream.rechunk(1),
      Stream.map((index) => new Uint8Array(1024 ** 2).fill(index)),
    ),
  );
  const read = yield* Stream.runFold(
    store.get(hash),
    () => 0,
    (total, { length }) => total + length,
  );

  return { size, read };
}).pipe(Effect.provide(FetchHttpClient.layer), Effect.runPromise);

console.log(JSON.stringify({ size, read, grew: mostUsed() - before }));
