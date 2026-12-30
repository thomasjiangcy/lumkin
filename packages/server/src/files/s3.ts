import { createHash, randomUUID } from "node:crypto";

import { AwsV4Signer } from "aws4fetch";
import { Data, Duration, Effect, Layer, Option, Redacted, Schedule, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http";

import { FileError, FileStore, isHash, type Part } from "./store.ts";

export const SavedBucket = Schema.Struct({
  url: Schema.String,
  name: Schema.String,
  region: Schema.String,
  keyId: Schema.String,
  key: Schema.RedactedFromValue(Schema.String),
});

export type Bucket = typeof SavedBucket.Type;

export class BucketRefused extends Data.TaggedError("BucketRefused")<{
  readonly status: number;
  readonly code: string;
  readonly region: string;
}> {}

export class BucketUnreachable extends Data.TaggedError("BucketUnreachable") {}

type Sending = {
  readonly query?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: Uint8Array;
};

const pieceSize = 8 * 1024 ** 2;
const nothing = new Uint8Array();
const answersWithin = Duration.minutes(2);
const stalledAfter = Duration.minutes(1);

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const inside = (xml: string, tag: string) =>
  new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1] ?? "";

const passing = (error: BucketRefused | BucketUnreachable) =>
  error._tag === "BucketUnreachable" || error.status >= 500 || error.status === 429;

export const bucketRequests = Effect.fnUntraced(function* (bucket: Bucket) {
  const client = yield* HttpClient.HttpClient;

  const answered = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
    const xml = yield* Effect.mapError(response.text, () => new BucketUnreachable());

    if (response.status >= 300 || /<Error[\s>]/.test(xml)) {
      return yield* new BucketRefused({
        status: response.status < 300 ? 500 : response.status,
        code: inside(xml, "Code"),
        region: inside(xml, "Region"),
      });
    }
    return { xml, headers: response.headers };
  });

  const execute = Effect.fnUntraced(function* (
    method: "GET" | "HEAD" | "PUT" | "POST" | "DELETE",
    name: string,
    { query = {}, headers = {}, body = nothing }: Sending = {},
  ) {
    const asked = new URLSearchParams(query).toString();
    const signed = yield* Effect.promise(() =>
      new AwsV4Signer({
        method,
        url: `${bucket.url}/${name}${asked === "" ? "" : `?${asked}`}`,
        headers: { ...headers, "x-amz-content-sha256": sha256(body) },
        accessKeyId: bucket.keyId,
        secretAccessKey: Redacted.value(bucket.key),
        region: bucket.region,
        service: "s3",
      }).sign(),
    );
    const request = HttpClientRequest.make(method)(signed.url).pipe(
      HttpClientRequest.setHeaders(signed.headers),
    );

    return yield* client
      .execute(
        method === "PUT" || method === "POST"
          ? HttpClientRequest.bodyUint8Array(request, body)
          : request,
      )
      .pipe(
        Effect.timeout(answersWithin),
        Effect.mapError(() => new BucketUnreachable()),
      );
  });

  const persist = <A>(effect: Effect.Effect<A, BucketRefused | BucketUnreachable>) =>
    Effect.retry(effect, {
      times: 2,
      while: passing,
      schedule: Schedule.exponential(Duration.millis(500)),
    });

  return {
    send: (...asked: Parameters<typeof execute>) =>
      persist(Effect.flatMap(execute(...asked), answered)),
    read: (name: string, part?: Part) =>
      execute(
        "GET",
        name,
        part && {
          headers: { range: `bytes=${part.offset}-${part.offset + part.bytesToRead - 1}` },
        },
      ).pipe(
        Effect.flatMap((response) =>
          response.status < 300
            ? Effect.succeed(response.stream)
            : Effect.flatMap(answered(response), () => Effect.fail(new BucketUnreachable())),
        ),
        persist,
      ),
  };
});

export const toFileError = (error: BucketRefused | BucketUnreachable) =>
  error._tag === "BucketRefused" && error.status === 404 && error.code !== "NoSuchBucket"
    ? new FileError({ reason: "NotFound", message: "The bucket doesn't have this file." })
    : new FileError({
        reason: "Unavailable",
        message:
          error._tag === "BucketRefused"
            ? `The bucket answered ${error.status} ${error.code}`.trim()
            : "The bucket didn't answer.",
      });

export const s3 = Effect.fn("files.s3")(function* (bucket: Bucket, folder: string) {
  const { send, read } = yield* bucketRequests(bucket);
  const nameOf = (hash: string) => `${folder}/${hash}`;

  const put = <E>(contents: Stream.Stream<Uint8Array, E>) =>
    Effect.suspend(() => {
      const partial = `${folder}/partial/${randomUUID()}`;
      const hash = createHash("sha256");
      const piece = new Uint8Array(pieceSize);
      const etags: Array<string> = [];
      let filled = 0;
      let size = 0;
      let uploadId: string | undefined;

      const sendPiece = Effect.gen(function* () {
        uploadId ??= inside(
          (yield* send("POST", partial, { query: { uploads: "" } })).xml,
          "UploadId",
        );
        const { headers } = yield* send("PUT", partial, {
          query: { partNumber: String(etags.length + 1), uploadId },
          body: piece.subarray(0, filled),
        });

        etags.push(headers["etag"] ?? "");
        filled = 0;
      });

      const add = Effect.fnUntraced(function* (chunk: Uint8Array) {
        hash.update(chunk);
        size += chunk.length;

        for (let at = 0; at < chunk.length;) {
          if (filled === pieceSize) {
            yield* Effect.mapError(sendPiece, toFileError);
          }
          const taken = chunk.subarray(at, at + pieceSize - filled);

          piece.set(taken, filled);
          filled += taken.length;
          at += taken.length;
        }
      });

      const finish = Effect.gen(function* () {
        const stored = { hash: hash.digest("hex"), size };

        if (uploadId === undefined) {
          yield* send("PUT", nameOf(stored.hash), { body: piece.subarray(0, filled) });

          return stored;
        }
        yield* sendPiece;
        yield* send("POST", partial, {
          query: { uploadId },
          body: new TextEncoder().encode(
            `<CompleteMultipartUpload>${etags
              .map(
                (etag, index) =>
                  `<Part><PartNumber>${index + 1}</PartNumber><ETag>${etag}</ETag></Part>`,
              )
              .join("")}</CompleteMultipartUpload>`,
          ),
        });
        yield* send("PUT", nameOf(stored.hash), {
          headers: { "x-amz-copy-source": `/${bucket.name}/${partial}` },
        });
        yield* Effect.ignore(send("DELETE", partial));

        return stored;
      });

      const giveUp = Effect.suspend(() =>
        uploadId === undefined
          ? Effect.void
          : Effect.andThen(
              Effect.ignore(send("DELETE", partial, { query: { uploadId } })),
              Effect.ignore(send("DELETE", partial)),
            ),
      );

      return Stream.runForEach(contents, add).pipe(
        Effect.andThen(Effect.mapError(finish, toFileError)),
        Effect.onError(() => giveUp),
      );
    });

  return FileStore.of({
    put,
    get: (hash, part) =>
      isHash(hash)
        ? read(nameOf(hash), part).pipe(
            Effect.map((contents) =>
              contents.pipe(
                Stream.mapError(() => new BucketUnreachable()),
                Stream.timeoutOrElse({
                  duration: stalledAfter,
                  orElse: () => Stream.fail(new BucketUnreachable()),
                }),
              ),
            ),
            Stream.unwrap,
            Stream.mapError(toFileError),
          )
        : Stream.fail(new FileError({ reason: "NotFound", message: `No file ${hash}` })),
    has: (hash) =>
      isHash(hash)
        ? send("HEAD", nameOf(hash)).pipe(
            Effect.map(({ headers }) => Option.some(Number(headers["content-length"]))),
            Effect.mapError(toFileError),
            Effect.catchIf(
              ({ reason }) => reason === "NotFound",
              () => Effect.succeedNone,
            ),
          )
        : Effect.succeedNone,
    remove: (hash) =>
      isHash(hash)
        ? send("DELETE", nameOf(hash)).pipe(Effect.asVoid, Effect.mapError(toFileError))
        : Effect.void,
  });
});

export const layerAt = (bucket: Bucket, folder: string) =>
  Layer.effect(FileStore, s3(bucket, folder));
