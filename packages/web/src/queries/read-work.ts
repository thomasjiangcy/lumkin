import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Id } from "@lumkin/api/ids.ts";
import { AllWork, Moment, Piece } from "@lumkin/api/work.ts";

import { keepConnected } from "./keep-connected.ts";
import { Updates } from "./updates.ts";

const Unavailable = Schema.TaggedStruct("Unavailable", {});
const unavailable = () => Unavailable.make({});

const signingIn = Stream.fromEffect(
  Effect.sync(() => location.replace(`/sign-in?next=${encodeURIComponent(location.pathname)}`)),
).pipe(Stream.drain, Stream.concat(Stream.never));

export class ReadWork extends Query.StreamService<ReadWork>()("work/ReadWork", {
  args: {},
  success: Schema.Struct({ work: Schema.NullOr(AllWork), connected: Schema.Boolean }),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);
      const { listen } = yield* Updates;

      return () =>
        Stream.suspend(() => {
          let last: typeof AllWork.Type | null = null;

          return listen.pipe(
            Stream.mapEffect(() => work.list()),
            Stream.map((read) => {
              last = read;
              return { work: last, connected: true };
            }),
            Stream.catchTag("Unauthorized", () => signingIn),
            Stream.catchCause(() => Stream.sync(() => ({ work: last, connected: false }))),
            keepConnected,
          );
        });
    }),
  );
}

export class ReadPiece extends Query.StreamService<ReadPiece>()("work/ReadPiece", {
  args: { id: Id },
  success: Schema.Union([Schema.Literal("gone"), Piece]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);
      const { listen } = yield* Updates;

      return ({ id }) =>
        listen.pipe(
          Stream.filter(
            (update) =>
              update.type === "listening" ||
              (update.type === "thread-changed" && update.threadId === id),
          ),
          Stream.mapEffect(() => work.read({ params: { id } })),
          Stream.catchTags({
            Unauthorized: () => signingIn,
            NotFound: () => Stream.concat(Stream.make("gone" as const), Stream.never),
          }),
          Stream.catchCause(() => Stream.empty),
          keepConnected,
        );
    }),
  );
}

export class ReadHistory extends Query.Service<ReadHistory>()("work/ReadHistory", {
  args: { id: Id, at: Schema.Int },
  success: Schema.Array(Moment),
  error: Unavailable,
  staleTime: 0,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return ({ id }) => Effect.mapError(work.history({ params: { id } }), unavailable);
    }),
  );
}

export class ReadFiles extends Query.Service<ReadFiles>()("work/ReadFiles", {
  args: { id: Id, at: Schema.Int },
  success: Schema.Struct({ paths: Schema.Array(Schema.String), more: Schema.Boolean }),
  error: Unavailable,
  staleTime: 0,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return ({ id }) => Effect.mapError(work.files({ params: { id } }), unavailable);
    }),
  );
}

export class ReadWorkFile extends Query.Service<ReadWorkFile>()("work/ReadWorkFile", {
  args: { id: Id, path: Schema.String, at: Schema.Int },
  success: Schema.Struct({ text: Schema.String }),
  error: Unavailable,
  staleTime: 0,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return ({ id, path }) =>
        Effect.mapError(work.file({ params: { id }, query: { path } }), unavailable);
    }),
  );
}
