import { randomUUID } from "node:crypto";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  Context,
  Effect,
  Layer,
  Option,
  Redacted,
  Ref,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { Control } from "#control/control.ts";
import { setShared, sharedSetting } from "#control/settings.ts";
import { dataDirectory } from "#data-directory.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { SecretStore } from "#secrets/store.ts";
import { local } from "./local.ts";
import { atStart, type FilesKept, type Place } from "./kept.ts";
import {
  type Bucket,
  type BucketRefused,
  bucketRequests,
  type BucketUnreachable,
  s3,
  toFileError,
} from "./s3.ts";
import type { FileError, FileStore } from "./store.ts";

export interface Progress {
  readonly moved: number;
  readonly total: number;
  readonly stopped: "no-room" | "unavailable" | null;
}

type BucketFailure = BucketRefused | BucketUnreachable;

export const notStarted: Progress = { moved: 0, total: 0, stopped: null };

const SavedBucket = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    name: Schema.String,
    region: Schema.String,
    keyId: Schema.String,
    key: Schema.RedactedFromValue(Schema.String),
  }),
);

const secretFor = (id: string) => `bucket.${id}`;

const markFor = (id: string) => `places/${id}`;

const make = Effect.gen(function* () {
  const context = yield* Effect.context<
    Effect.Services<ReturnType<typeof local>> | Effect.Services<ReturnType<typeof s3>>
  >();
  const control = yield* Control;
  const secrets = yield* SecretStore;
  const folder = yield* dataDirectory;
  const lock = yield* Semaphore.make(1);
  const version = yield* SubscriptionRef.make(0);
  const changed = SubscriptionRef.update(version, (n) => n + 1);

  const kept = sharedSetting("files.kept").pipe(
    Effect.map(Option.getOrElse(() => atStart)),
    Effect.provideService(Control, control),
    Effect.orDie,
  );

  const requests = (bucket: Bucket) => Effect.provideContext(bucketRequests(bucket), context);

  const save = Effect.fnUntraced(function* (id: string, bucket: Bucket) {
    const value = yield* Schema.encodeEffect(SavedBucket)(bucket);

    yield* secrets.set(secretFor(id), Redacted.make(value));
  }, Effect.orDie);

  const bucketOf = Effect.fnUntraced(function* (id: string) {
    const saved = Option.getOrThrow(yield* secrets.get(secretFor(id)));

    return yield* Schema.decodeEffect(SavedBucket)(Redacted.value(saved));
  }, Effect.orDie);

  return Places.of({
    kept,
    changes: SubscriptionRef.changes(version),
    progress: yield* Ref.make(notStarted),
    update: (next) =>
      lock.withPermit(
        Effect.gen(function* () {
          const wanted = next(yield* kept);

          if (wanted !== null) {
            yield* setShared("files.kept", wanted).pipe(
              Effect.provideService(Control, control),
              Effect.orDie,
            );
            yield* changed;
          }
          return wanted !== null;
        }),
      ),
    keep: Effect.fnUntraced(function* (bucket) {
      const id = randomUUID();
      const { send } = yield* requests(bucket);

      yield* send("PUT", markFor(id));
      yield* save(id, bucket);
      return { kind: "bucket", id, name: bucket.name, host: new URL(bucket.url).host };
    }),
    isAt: Effect.fnUntraced(function* (id: string, bucket: Bucket) {
      const { send } = yield* requests(bucket);

      return yield* send("HEAD", markFor(id)).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error._tag === "BucketRefused" && error.status === 404,
          () => Effect.succeed(false),
        ),
      );
    }),
    leave: Effect.fnUntraced(function* (id: string) {
      const { send } = yield* requests(yield* bucketOf(id));

      yield* Effect.mapError(send("DELETE", markFor(id)), toFileError);
    }),
    rekey: (id, bucket) => Effect.andThen(save(id, bucket), changed),
    forget: (id) => Effect.orDie(secrets.remove(secretFor(id))),
    storeFor: (place, memberId) =>
      Effect.gen(function* () {
        return place.kind === "server"
          ? yield* Effect.orDie(local(join(folder, "people", memberId, "files")))
          : yield* s3(yield* bucketOf(place.id), `people/${memberId}/files`);
      }).pipe(Effect.provideContext(context)),
  });
});

export class Places extends Context.Service<
  Places,
  {
    readonly kept: Effect.Effect<FilesKept>;
    readonly changes: Stream.Stream<number>;
    readonly progress: Ref.Ref<Progress>;
    readonly update: (next: (kept: FilesKept) => FilesKept | null) => Effect.Effect<boolean>;
    readonly keep: (bucket: Bucket) => Effect.Effect<Place, BucketFailure>;
    readonly isAt: (id: string, bucket: Bucket) => Effect.Effect<boolean, BucketFailure>;
    readonly leave: (id: string) => Effect.Effect<void, FileError>;
    readonly rekey: (id: string, bucket: Bucket) => Effect.Effect<void>;
    readonly forget: (id: string) => Effect.Effect<void>;
    readonly storeFor: (
      place: Place,
      memberId: string,
    ) => Effect.Effect<Context.Service.Shape<typeof FileStore>>;
  }
>()("lumkin/files/Places") {
  static readonly layer = Layer.effect(Places, make).pipe(
    Layer.provide([LocalSecrets.shared, FetchHttpClient.layer, NodeServices.layer]),
  );
}
