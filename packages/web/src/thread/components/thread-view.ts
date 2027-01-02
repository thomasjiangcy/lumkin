import { Check } from "lucide";
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "@effect/ui/html";
import { Deferred, Effect, Queue, Schedule, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import { Ask, type Connection, filesPerMessage, LumkinApi, maxUploadBytes } from "@lumkin/api";
import { isVideo, type StoredFile, StoredFile as FilePart } from "@lumkin/api/content.ts";
import { Id } from "@lumkin/api/ids.ts";

import {
  dayOf,
  exchanges,
  firstNew,
  folded,
  isAnswer,
  isOverfull,
  markArrived,
  parentOf,
  project,
  replyKeys,
  threadLines,
  withSent,
  type Item,
  type ThreadOn,
} from "#domain/thread.ts";
import { latestHeld } from "#domain/held.ts";
import { problemOf } from "#domain/problems.ts";
import { DressedFlame } from "#components/flame.ts";
import { Icon } from "#components/icons.ts";
import { LiveFlame } from "#components/live-flame.ts";
import { AskCard } from "./ask-card.ts";
import { PinnedAsks } from "./pinned-asks.ts";
import { SetupDrawer } from "./setup-drawer.ts";
import { Attached, pictures } from "./attachments.ts";
import { tooLarge } from "./file-notes.ts";
import { canSend, Composer, type ComposerMessages, writing } from "./composer.ts";
import { Letter } from "./letter.ts";
import { ModelCard, startFor } from "./model-card.ts";
import {
  ChannelDisconnected,
  GoogleDisconnected,
  ReconnectChannel,
  ReconnectingChannel,
} from "./disconnected.ts";
import { TranscriptionStopped } from "./transcription-stopped.ts";
import { ModelDisconnected } from "./model-disconnected.ts";
import { ReadEarlier } from "#queries/earlier-events.ts";
import { ReadMessage } from "#queries/read-message.ts";
import { ReadThread, ThreadId } from "#queries/read-thread.ts";
import { Updates } from "#queries/updates.ts";
import { greeting } from "./clock.ts";
import { FollowLatest, latest, NearEarlier } from "./follow-latest.ts";
import { dimensionsOf } from "./video-dimensions.ts";
import {
  Bubble,
  EarlierFailed,
  Files,
  isBubble,
  Line,
  EventLine,
  NameLine,
  type Replies,
  StepsBubble,
  StepsLine,
  Thinking,
  ThreadLine,
} from "./thread-lines.ts";
import { ThreadViewMessage } from "./thread-view-message.ts";
import { WatchCard } from "./watch-card.ts";
import { shortVersion } from "@lumkin/words/versions.ts";
import { words } from "#words.ts";

export const ThreadViewEvents = UiSchema.TaggedEnum({
  OpenedThread: { id: Id },
  OpenedReply: { eventId: Id },
  StartedThread: { id: Id },
});

const SendTo = Schema.Union([ThreadId, Schema.Struct({ on: Id })]);

export class SendMessage extends Command.Service<SendMessage>()("thread/SendMessage", {
  args: {
    thread: SendTo,
    key: Schema.String,
    text: Schema.String,
    files: Schema.Array(FilePart),
    again: Schema.NullOr(Schema.String),
  },
  success: ThreadViewMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, key: shown, text, files, again }) => {
        const idempotencyKey = again ?? crypto.randomUUID();
        const to =
          typeof thread === "object"
            ? Effect.map(
                lumkin.threads.start({ payload: { parentEventId: thread.on } }),
                ({ id }) => id,
              )
            : Effect.succeed(thread);

        return Effect.flatMap(to, (id) =>
          lumkin.threads
            .send({
              params: { id },
              headers: { "idempotency-key": idempotencyKey },
              payload: {
                content: [
                  ...(text === "" ? [] : [{ type: "text" as const, text }]),
                  ...files.map(({ hash, name, dimensions }) => ({
                    type: "file" as const,
                    hash,
                    ...(name === undefined ? {} : { name }),
                    ...(dimensions === undefined ? {} : { dimensions }),
                  })),
                ],
              },
            })
            .pipe(
              Effect.map(({ id: queueId, createdAt: time }) =>
                typeof thread === "object" && id !== "main"
                  ? ThreadViewMessage.StartedThread({ key: shown, queueId, time, id })
                  : ThreadViewMessage.SucceededSendMessage({ key: shown, queueId, time }),
              ),
            ),
        ).pipe(
          Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }),
          Effect.match({
            onSuccess: (sent) => sent,
            onFailure: () =>
              ThreadViewMessage.FailedSendMessage({ key: shown, text, idempotencyKey }),
          }),
        );
      };
    }),
  );
}

const changeUpload =
  (key: string, change: (upload: Attached["upload"]) => Attached["upload"]) =>
  (attached: ReadonlyArray<Attached>) =>
    attached.map((file) => (file.key === key ? { ...file, upload: change(file.upload) } : file));

export class UploadFile extends Command.Service<UploadFile>()("thread/UploadFile", {
  args: { key: Schema.String, file: Schema.instanceOf(File) },
  success: ThreadViewMessage,
  stream: true,
  group: ["key"],
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ key, file }) =>
      Stream.callback<typeof ThreadViewMessage.Type>(
        Effect.fnUntraced(function* (queue) {
          const request = new XMLHttpRequest();
          const uploaded = yield* Deferred.make<string>();
          const say = (message: typeof ThreadViewMessage.Type) => Queue.offerUnsafe(queue, message);
          const failed = (failure: string) => {
            say(ThreadViewMessage.FailedUpload({ key, failure }));
            Queue.endUnsafe(queue);
          };

          if (pictures.has(file.type)) {
            const url = URL.createObjectURL(file);
            say(ThreadViewMessage.ShowedPreview({ key, url }));
            yield* Effect.addFinalizer(() => Effect.sync(() => URL.revokeObjectURL(url)));
          }

          request.upload.addEventListener("progress", ({ loaded, total }) =>
            say(ThreadViewMessage.UploadProgressed({ key, progress: loaded / total })),
          );
          request.addEventListener("load", () => {
            if (request.status === 201) {
              return Deferred.doneUnsafe(
                uploaded,
                Effect.succeed(JSON.parse(request.response).hash),
              );
            }
            failed(
              request.status === 413
                ? tooLarge
                : request.status === 507
                  ? words.filesNoRoom
                  : request.status === 503
                    ? words.filesCannotSave
                    : words.filesNotUploaded,
            );
          });
          request.addEventListener("error", () => failed(words.filesNotUploadedOffline));
          request.open("POST", "/files");
          request.setRequestHeader("content-type", file.type || "application/octet-stream");
          request.send(file);

          yield* Effect.addFinalizer(() => Effect.sync(() => request.abort()));

          const hash = yield* Deferred.await(uploaded);
          const dimensions = isVideo(file.type) ? yield* dimensionsOf(hash) : undefined;

          say(
            ThreadViewMessage.Uploaded({
              key,
              hash,
              ...(dimensions === undefined ? {} : { dimensions }),
            }),
          );
          Queue.endUnsafe(queue);
        }),
      ),
    ),
  );
}

export class StopTurn extends Command.Service<StopTurn>()("thread/StopTurn", {
  args: { thread: ThreadId },
  success: ThreadViewMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread }) =>
        lumkin.threads.stop({ params: { id: thread } }).pipe(
          Effect.match({
            onSuccess: () => ThreadViewMessage.FinishedStop({ stopped: true }),
            onFailure: () => ThreadViewMessage.FinishedStop({ stopped: false }),
          }),
        );
    }),
  );
}

export class MarkRead extends Command.Service<MarkRead>()("thread/MarkRead", {
  args: { thread: Id, upTo: Schema.Int },
  success: Schema.Void,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, upTo }) =>
        Effect.ignore(lumkin.threads.markRead({ params: { id: thread }, payload: { upTo } }));
    }),
  );
}

export class LetGo extends Command.Service<LetGo>()("thread/LetGo", {
  args: { thread: ThreadId },
  success: Schema.Void,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Updates,
      ({ letGo }) =>
        ({ thread }) =>
          Effect.asVoid(letGo(thread)),
    ),
  );
}

export const WaitToWelcome = Command.make("WaitToWelcome", { args: { ms: Schema.Int } }, ({ ms }) =>
  Effect.as(Effect.sleep(ms), ThreadViewMessage.WaitedToWelcome()),
);

const overfull = (
  thread: AsyncResult.AsyncResult<
    {
      readonly connected: boolean;
      readonly readUpTo: number | null;
      readonly events: Parameters<typeof isOverfull>[0];
    },
    unknown
  >,
  id: typeof ThreadId.Type,
  newAfter: number | null,
) =>
  AsyncResult.isSuccess(thread) &&
  thread.value.connected &&
  isOverfull(
    thread.value.events,
    id === "main" ? Number.MAX_SAFE_INTEGER : (newAfter ?? thread.value.readUpTo ?? 0),
  );

const needsModel = (
  thread: AsyncResult.AsyncResult<
    { readonly connections: ReadonlyArray<typeof Connection.Type> },
    unknown
  >,
) =>
  AsyncResult.isSuccess(thread) && !thread.value.connections.some(({ kind }) => kind === "model");

const putBack = (
  {
    draft,
    attached,
    attachedCount,
  }: {
    readonly draft: string;
    readonly attached: ReadonlyArray<Attached>;
    readonly attachedCount: number;
  },
  text: string,
  files: ReadonlyArray<typeof StoredFile.Type>,
) => ({
  draft: [text, draft].filter((each) => each !== "").join("\n\n"),
  attachedCount: attachedCount + files.length,
  attached: [
    ...files.map((file, index) => ({
      key: `file-${attachedCount + index + 1}`,
      name: file.name ?? words.filesUntitled,
      mediaType: file.mediaType,
      size: file.size,
      upload: {
        _tag: "Uploaded" as const,
        hash: file.hash,
        ...(file.dimensions === undefined ? {} : { dimensions: file.dimensions }),
      },
    })),
    ...attached,
  ],
});

const hashesOf = (files: ReadonlyArray<typeof FilePart.Type>) =>
  files.flatMap(({ hash }) => (hash === undefined ? [] : [hash]));

const onComposer: ComposerMessages<typeof ThreadViewMessage.Type> = {
  typed: (text) => ThreadViewMessage.UpdatedDraft({ text }),
  picked: (files) => ThreadViewMessage.PickedFiles({ files }),
  removed: (key) => ThreadViewMessage.RemovedFile({ key }),
  send: ThreadViewMessage.RequestedSend(),
  stop: ThreadViewMessage.RequestedStop(),
  jump: ThreadViewMessage.ClickedJumpToLatest(),
};

export const ThreadView = Html.component({
  name: "ThreadView",
  props: Schema.Struct({
    thread: Schema.NullOr(ThreadId),
    on: Schema.NullOr(Id),
    open: Schema.NullOr(Id),
    showing: Schema.NullOr(Schema.Int),
    now: Schema.Number,
    timeZone: Schema.String,
    enterSends: Schema.Boolean,
    origin: Schema.String,
  }),
  model: Schema.Struct({
    open: Schema.Array(Schema.String),
    draft: Schema.String,
    edited: Schema.NullOr(Schema.String),
    notice: Schema.NullOr(Schema.String),
    count: Schema.Int,
    sent: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        text: Schema.String,
        files: Schema.Array(FilePart),
        queueId: Schema.NullOr(Id),
        time: Schema.NullOr(Schema.Number),
        arrived: Schema.Boolean,
      }),
    ),
    failed: Schema.NullOr(
      Schema.Struct({
        text: Schema.String,
        hashes: Schema.Array(Schema.String),
        idempotencyKey: Schema.String,
      }),
    ),
    attached: Schema.Array(Attached),
    attachedCount: Schema.Int,
    dropping: Schema.Boolean,
    atLatest: Schema.Boolean,
    waited: Schema.NullOr(Schema.Struct({ key: Schema.String, seconds: Schema.Int })),
    stopping: Schema.Boolean,
    welcome: Schema.NullOr(Schema.Literals(["connected", "fading", "going"])),
    reconnecting: Schema.NullOr(Schema.String),
    reconnectingChannel: Schema.NullOr(ReconnectingChannel),
    expandedAsk: Schema.NullOr(Schema.String),
    drawer: Schema.NullOr(
      Schema.Struct({ ask: Ask, open: Schema.Boolean, atOnce: Schema.optionalKey(Schema.Boolean) }),
    ),
    visible: Schema.Boolean,
    ruleFor: Schema.NullOr(Schema.Int),
    newAfter: Schema.NullOr(Schema.Int),
    marked: Schema.Int,
    back: Schema.Boolean,
  }),
  message: ThreadViewMessage,
  events: ThreadViewEvents,
  queries: {
    thread: {
      query: ReadThread,
      args: ({ props }) => (props.thread === null ? undefined : { thread: props.thread }),
      onChange: () => ThreadViewMessage.Looked({ visible: null }),
    },
    main: {
      query: ReadThread,
      args: ({ props }) => (props.thread === "main" ? undefined : { thread: "main" as const }),
    },
    message: {
      query: ReadMessage,
      args: ({ props }) => (props.on === null ? undefined : { eventId: props.on }),
    },
    earlier: {
      query: ReadEarlier,
      args: ({ props, model, queries }) => {
        const { thread } = queries;

        return props.thread === null ||
          !model.back ||
          !AsyncResult.isSuccess(thread) ||
          thread.value.earlier === null
          ? undefined
          : {
              thread: props.thread,
              before: thread.value.earlier,
              showSteps: thread.value.showSteps,
            };
      },
      dropPrevious: true,
      restore: false,
    },
  },
}).make({
  init: () => ({
    open: [],
    draft: "",
    notice: null,
    edited: null,
    sent: [],
    count: 0,
    failed: null,
    attached: [],
    attachedCount: 0,
    dropping: false,
    atLatest: true,
    waited: null,
    stopping: false,
    welcome: null,
    reconnecting: null,
    reconnectingChannel: null,
    expandedAsk: null,
    drawer: null,
    visible: true,
    ruleFor: null,
    newAfter: null,
    marked: 0,
    back: false,
  }),
  subscriptions: ({ props }) => [
    props.showing !== null &&
      HtmlSubscription.onVisibility((visible) => ThreadViewMessage.Looked({ visible })),
  ],
  update: {
    ClickedTool: ($, { key }) =>
      $.evolve({
        open: (open) => (open.includes(key) ? open.filter((each) => each !== key) : [...open, key]),
      }),
    ClickedEdit: ($, { key, text, files }) =>
      $.evolve({ edited: key, ...putBack($.model, text, files) }).run(
        HtmlCommand.focus(writing, () => Component.noop),
      ),
    UpdatedDraft: ($, { text }) =>
      $.evolve({
        draft: text,
        failed: (failed) => (text === "" && $.model.attached.length === 0 ? null : failed),
      }),
    RemovedFile: ($, { key }) =>
      $.evolve({ attached: (attached) => attached.filter((file) => file.key !== key) }).run(
        Command.interrupt(UploadFile, { key }),
      ),
    PickedFiles: ($, { files }) => {
      if (needsModel($.queries.thread)) {
        return $.model;
      }
      const taken = files
        .slice(0, Math.max(filesPerMessage - $.model.attached.length, 0))
        .map((file, index) => ({ key: `file-${$.model.attachedCount + index + 1}`, file }));
      const fits = taken.filter(({ file }) => file.size <= maxUploadBytes);

      return $.evolve({
        dropping: false,
        attachedCount: (count) => count + taken.length,
        notice: (notice) =>
          taken.length < files.length
            ? words.filesTooMany({ most: String(filesPerMessage) })
            : notice,
        attached: (attached) => [
          ...attached,
          ...taken.map(({ key, file }) => ({
            key,
            name: file.name,
            mediaType: file.type || "application/octet-stream",
            size: file.size,
            upload:
              file.size <= maxUploadBytes
                ? { _tag: "Uploading" as const, progress: 0, preview: null }
                : { _tag: "Failed" as const, failure: tooLarge },
          })),
        ],
      }).run(...fits.map(({ key, file }) => UploadFile.make({ key, file })));
    },
    DraggedFilesIn: ($) => $.evolve({ dropping: true }),
    DraggedFilesOut: ($) => $.evolve({ dropping: false }),
    ShowedPreview: ($, { key, url }) =>
      $.evolve({
        attached: changeUpload(key, (upload) =>
          upload._tag === "Uploading" ? { ...upload, preview: url } : upload,
        ),
      }),
    UploadProgressed: ($, { key, progress }) =>
      $.evolve({
        attached: changeUpload(key, (upload) =>
          upload._tag === "Uploading" ? { ...upload, progress } : upload,
        ),
      }),
    Uploaded: ($, { key, hash, dimensions }) =>
      $.evolve({
        attached: changeUpload(key, () => ({
          _tag: "Uploaded",
          hash,
          ...(dimensions === undefined ? {} : { dimensions }),
        })),
      }),
    FailedUpload: ($, { key, failure }) =>
      $.evolve({
        attached: changeUpload(key, () => ({ _tag: "Failed", failure })),
      }),
    RequestedSend: ($) => {
      const text = $.model.draft.trim();
      const key = `sent-${$.model.count + 1}`;
      const files = $.model.attached.flatMap(({ name, mediaType, size, upload }) => {
        if (upload._tag !== "Uploaded") {
          return [];
        }
        const { _tag, ...stored } = upload;

        return [{ type: "file" as const, name, mediaType, size, ...stored }];
      });
      const { failed } = $.model;
      const isSame = failed?.text === text && hashesOf(files).join() === failed.hashes.join();

      return needsModel($.queries.thread) || !canSend($.model.draft, $.model.attached)
        ? $.model
        : $.evolve({
            draft: "",
            attached: [],
            notice: null,
            failed: null,
            sent: (sent) => [
              ...sent,
              { key, text, files, queueId: null, time: null, arrived: false },
            ],
            count: (count) => count + 1,
          }).run(
            SendMessage.make({
              thread: $.props.thread ?? { on: $.props.on ?? "" },
              key,
              text,
              files,
              again: isSame ? failed.idempotencyKey : null,
            }),
          );
    },
    SucceededSendMessage: ($, { key, queueId, time }) =>
      $.evolve({
        sent: (sent) => sent.map((each) => (each.key === key ? { ...each, queueId, time } : each)),
      }),
    FailedSendMessage: ($, { key, text, idempotencyKey }) => {
      const files = $.model.sent.find((each) => each.key === key)?.files ?? [];

      return $.evolve({
        sent: (sent) => sent.filter((each) => each.key !== key),
        ...putBack($.model, text, files),
        failed: { text, hashes: hashesOf(files), idempotencyKey },
        notice: words.threadNotSent,
      });
    },
    ScrolledThread: ($, { atLatest }) => {
      const thread = $.props.thread;
      const scrolled = $.evolve({ atLatest, back: (back) => back && !atLatest });

      return thread !== null && atLatest && overfull($.queries.thread, thread, $.model.newAfter)
        ? scrolled.run(LetGo.make({ thread }).pipe(Command.asNoop))
        : scrolled;
    },
    Waited: ($, { key, seconds }) => $.evolve({ waited: { key, seconds } }),
    ClickedJumpToLatest: ($) =>
      $.run(
        HtmlCommand.scrollIntoView(latest, () => Component.noop, {
          block: "end",
          behavior: "smooth",
        }),
      ),
    RequestedStop: ($) => {
      const thread = $.props.thread;

      return $.model.stopping || thread === null
        ? $.model
        : $.evolve({ stopping: true, notice: null }).run(StopTurn.make({ thread }));
    },
    FinishedStop: ($, { stopped }) =>
      $.evolve({
        stopping: false,
        notice: stopped ? null : words.threadNotStopped,
      }),
    ConnectedModel: ($) => $.evolve({ welcome: "connected" }).run(WaitToWelcome.make({ ms: 900 })),
    WaitedToWelcome: ($) =>
      $.model.welcome === "connected"
        ? $.evolve({ welcome: "fading" }).run(WaitToWelcome.make({ ms: 220 }))
        : $.evolve({ welcome: "going" }),
    Welcomed: ($) => $.evolve({ welcome: null, reconnecting: null }),
    RequestedReconnect: ($, { connection }) => $.evolve({ reconnecting: connection }),
    RequestedChannelReconnect: ($, { kind, account }) =>
      $.evolve({ reconnectingChannel: { kind, account } }),
    CancelledChannelReconnect: ($) => $.evolve({ reconnectingChannel: null }),
    ToggledAsk: ($, { key }) =>
      $.evolve({ expandedAsk: (expanded) => (expanded === key ? null : key) }),
    OpenedDrawer: ($, { ask }) => $.evolve({ drawer: { ask, open: true } }),
    ClosedDrawer: ($, { atOnce }) =>
      $.evolve({
        drawer: (drawer) => (drawer === null ? null : { ...drawer, open: false, atOnce }),
      }),
    ClickedThread: ($, { id }) => $.emit(ThreadViewEvents.OpenedThread({ id })),
    Looked: ($, { visible }) => {
      const thread = $.queries.thread;
      const id = $.props.thread;
      const showing = $.props.showing;
      const seen = visible ?? $.model.visible;
      const reconnected =
        AsyncResult.isSuccess(thread) &&
        thread.value.connections.some(
          (each) => each.kind === $.model.reconnectingChannel?.kind && problemOf(each) === null,
        );
      const reconnectingChannel = reconnected ? null : $.model.reconnectingChannel;
      const sent = AsyncResult.isSuccess(thread)
        ? markArrived($.model.sent, thread.value.events)
        : $.model.sent;
      const tooFull = id !== null && $.model.atLatest && overfull(thread, id, $.model.newAfter);
      const back = $.model.back && !tooFull;
      const lettingGo = tooFull ? [LetGo.make({ thread: id }).pipe(Command.asNoop)] : [];

      if (!seen || showing === null || id === null || !AsyncResult.isSuccess(thread)) {
        return $.evolve({ visible: seen, reconnectingChannel, sent, back }).run(...lettingGo);
      }
      const { readUpTo, events } = thread.value;
      const before = readUpTo ?? 0;
      const last = events.at(-1)?.seq ?? 0;
      const looked = $.evolve({
        visible: seen,
        sent,
        back,
        ruleFor: showing,
        newAfter: (newAfter) =>
          $.model.ruleFor === showing
            ? newAfter
            : id !== "main" && events.some((event) => event.seq > before && isAnswer(event))
              ? before
              : null,
        marked: (marked) => Math.max(marked, last),
      }).run(...lettingGo);

      return last > Math.max(before, $.model.marked)
        ? looked.run(MarkRead.make({ thread: id, upTo: last }).pipe(Command.asNoop))
        : looked;
    },
    NearedEarlier: ($) => ($.model.back ? $.loadMore("earlier") : $.evolve({ back: true })),
    ClickedReply: ($, { eventId }) => $.emit(ThreadViewEvents.OpenedReply({ eventId })),
    StartedThread: ($, { key, queueId, time, id }) =>
      $.evolve({
        sent: (sent) => sent.map((each) => (each.key === key ? { ...each, queueId, time } : each)),
      }).emit(ThreadViewEvents.StartedThread({ id })),
  },
  view: (
    h,
    {
      open,
      draft,
      edited,
      notice,
      sent,
      attached,
      dropping,
      atLatest,
      waited,
      welcome,
      reconnecting,
      reconnectingChannel,
      expandedAsk,
      drawer,
      ruleFor,
      newAfter,
      back,
    },
  ) => {
    const main = h.queries.main;
    const message = h.queries.message;
    const thread =
      !AsyncResult.isSuccess(h.queries.thread) &&
      h.props.on !== null &&
      AsyncResult.isSuccess(main) &&
      !AsyncResult.isInitial(message)
        ? AsyncResult.success({
            ...main.value,
            parent: AsyncResult.isSuccess(message) ? message.value : null,
            earlier: null,
            events: [],
            waiting: [],
            asks: [],
            held: [],
            threads: [],
            browser: null,
          })
        : h.queries.thread;
    const loaded = AsyncResult.isSuccess(thread);
    const parent = loaded ? thread.value.parent : null;
    const earlier = h.queries.earlier;
    const pages = AsyncResult.isSuccess(earlier) ? earlier.value.pages : [];
    const events = loaded
      ? [...pages.toReversed().flatMap((page) => page.events), ...thread.value.events]
      : [];
    const held = loaded ? latestHeld(...pages.map((page) => page.held), thread.value.held) : [];
    const showFrom =
      loaded && thread.value.connections.filter(({ kind }) => kind === "google").length > 1;
    const from = parent === null ? undefined : dayOf(parent.createdAt, h.props.timeZone);
    const projected = loaded
      ? project(events, thread.value.waiting, h.props.timeZone, from)
      : { items: [], working: false };
    const closed = needsModel(thread);
    const shown = closed
      ? projected.items.filter((item) => item.kind !== "pending")
      : projected.items;
    const allAsks = loaded && !closed ? thread.value.asks : [];
    const asks = allAsks.filter(({ kind }) => kind !== "hand-over");
    const handOver = allAsks.find(({ kind }) => kind === "hand-over");
    const newSignIns = loaded && h.props.thread === "main" ? thread.value.newSignIns : [];
    const release = loaded && h.props.thread === "main" ? thread.value.release : null;
    const updatedTo = loaded && h.props.thread === "main" ? thread.value.updatedTo : null;
    const items = withSent(shown, sent, h.props.now, h.props.timeZone, from);
    const browser = loaded ? thread.value.browser : null;
    const name = (loaded ? thread.value.appearance.name : null) ?? "Lumkin";
    const working = !closed && (projected.working || items.length > shown.length);
    const clock = h.props;
    const offline = loaded && !thread.value.connected;
    const showSteps = !loaded || thread.value.showSteps;
    const steps = folded(items, working);
    const introducing =
      welcome !== null &&
      items.length > 0 &&
      items.every(
        (item) => item.kind === "day" || (item.kind === "sent" && item.automationId === null),
      );
    const groups = introducing
      ? []
      : exchanges(steps.filter((item) => showSteps || item.kind !== "steps" || item.running));
    const ruled =
      loaded && newAfter !== null && ruleFor === h.props.showing
        ? firstNew(
            groups.flatMap((group) => group.items),
            newAfter,
          )
        : null;
    const last = groups.at(-1);
    const connections = h.props.thread === "main" && loaded ? thread.value.connections : null;
    const transcription = connections?.find((each) => each.kind === "transcription");
    const reconnectingTo =
      connections?.some(
        (each) => each.kind === reconnectingChannel?.kind && problemOf(each) === null,
      ) === false
        ? reconnectingChannel
        : null;
    const channels = (connections ?? []).flatMap((each) =>
      (each.kind === "telegram" || each.kind === "whatsapp") &&
      each.kind !== reconnectingTo?.kind &&
      problemOf(each) !== null
        ? [each]
        : [],
    );
    const googles = (connections ?? []).flatMap((each) =>
      each.kind === "google" && problemOf(each) !== null ? [each.account] : [],
    );
    const model =
      reconnecting === null
        ? connections?.filter((each) => each.kind === "model").find(({ refused }) => refused)
        : undefined;
    const scroller = h.main.class("scroller");
    const at = h.props.thread;
    const start = startFor(reconnecting);
    const modelCard =
      (closed || reconnecting !== null || welcome !== null) &&
      ModelCard(h, {
        key: start,
        props: { start, welcome },
        onEmit: {
          Connected: () => ThreadViewMessage.ConnectedModel(),
          Left: () => ThreadViewMessage.Welcomed(),
        },
      });
    const lines = loaded
      ? threadLines(events, thread.value.threads, sent)
      : new Map<string, ThreadOn>();
    const threadLine = (key: string) => {
      const on = lines.get(key);
      return on !== undefined && ThreadLine(h, on, on.id === h.props.open);
    };
    const replyAt =
      loaded && h.props.thread === "main" ? replyKeys(events) : new Map<string, string>();
    const reply = (key: string): Replies => {
      const on = lines.get(key);
      const eventId = replyAt.get(key);
      return eventId === undefined
        ? null
        : on === undefined
          ? { tap: ThreadViewMessage.ClickedReply({ eventId }), start: eventId }
          : { tap: ThreadViewMessage.ClickedThread({ id: on.id }), start: null };
    };
    const aside = (key: string) => h.div.key(`aside-${key}`).class("lumkin", "aside");
    const drawn = (item: Item, before: Item | undefined, next: Item | undefined) => {
      switch (item.kind) {
        case "pending":
          return Thinking(h, item, waited);
        case "steps":
          return next?.kind === "said"
            ? null
            : StepsBubble(h, item, !isBubble(next), StepsLine(h, item, clock, open, waited, at));
        case "said": {
          const steps = before?.kind === "steps" ? before : null;

          return Bubble(h, item, steps !== null && StepsLine(h, steps, clock, open, waited, at), {
            last: !isBubble(next),
            working: steps?.running ?? false,
            thread: threadLine(item.key),
            reply: reply(item.key),
          });
        }
        case "files":
          return Files(h, item, !isBubble(next), clock);
        case "held": {
          const shown = held.find(({ id }) => id === item.id);

          return (
            shown !== undefined &&
            aside(item.key).children(
              Letter(h, {
                key: item.key,
                props: {
                  held: shown,
                  before: held.find(({ replacedBy }) => replacedBy === item.id) ?? null,
                  showFrom,
                },
              }),
            )
          );
        }
        case "sent":
          return Bubble(
            h,
            item,
            item.automationId !== null &&
              NameLine(h, item.event?.title ?? item.name ?? words.threadReminder),
            {
              about: item.event !== null && EventLine(h, item.event, item.time, clock),
              last: true,
              working: false,
              thread: threadLine(item.key),
              reply: reply(item.key),
            },
          );
        case "failed":
          return aside(item.key).children(
            Line(h, item.key === edited ? { ...item, refused: null } : item, clock, open, at),
          );
        case "connected":
        case "run-failed":
        case "stopped":
          return aside(item.key).children(Line(h, item, clock, open, at));
        default:
          return Line(h, item, clock, open, at, threadLine(item.key));
      }
    };
    const replies = AsyncResult.isSuccess(main)
      ? (main.value.threads.find(({ id }) => id === h.props.thread)?.replies ?? 0)
      : 0;
    const on =
      parent !== null &&
      h.div
        .key("on")
        .class("on")
        .children(
          parentOf(parent, h.props.timeZone).map((item, index, all) =>
            drawn(item, all[index - 1], all[index + 1]),
          ),
          replies > 0 &&
            h.div.class("replies-rule").children(words.threadReplies({ count: replies })),
        );
    const more = AsyncResult.isSuccess(earlier) ? earlier.value.more._tag : null;
    const didntLoad = more === "Failed" || AsyncResult.isFailure(earlier);
    const canLoad = more === "Available" || (!back && loaded && thread.value.earlier !== null);
    const greets = loaded && (introducing || items.length === 0) && h.props.thread === "main";
    const introduces = welcome === null ? closed : introducing || welcome !== "going";

    const unsent = attached.length > 0 || sent.some(({ queueId }) => queueId === null);
    const page = h.div
      .class("thread", h.props.thread === "main" && "main", offline && "offline", greets && "empty")
      .attr("data-unsent", unsent ? "" : undefined);

    return (
      closed
        ? page
        : page
            .dropTarget({ accepts: ["Files"], dropEffect: "copy" })
            .on("dragenter", ThreadViewMessage.DraggedFilesIn())
            .on("dragleave", ThreadViewMessage.DraggedFilesOut())
            .on("drop", ({ files }) => ThreadViewMessage.PickedFiles({ files }))
    ).children(
      h.props.thread === "main" &&
        h.div
          .class("who", "paper")
          .attr("data-working", working ? "" : undefined)
          .attr("role", "img")
          .attr("aria-label", name)
          .children(
            DressedFlame(h, loaded ? thread.value.appearance.worn : null).onMount(LiveFlame()),
          ),
      (loaded
        ? scroller.onMount(
            FollowLatest({ sent: sent.at(-1)?.key ?? null, unread: ruled }).pipe(
              Mount.map((atLatest) => ThreadViewMessage.ScrolledThread({ atLatest })),
            ),
          )
        : scroller
      ).children(
        canLoad &&
          loaded &&
          h.div
            .key(`earlier-${pages.at(-1)?.earlier ?? thread.value.earlier}`)
            .onMount(NearEarlier().pipe(Mount.map(() => ThreadViewMessage.NearedEarlier()))),
        h.div
          .class("column")
          .ref(latest)
          .children(
            greets &&
              h.div
                .class(
                  "hello",
                  (welcome === "fading" || (welcome === "going" && introducing)) && "leaves",
                  welcome === "going" && introducing && "gone",
                  welcome === "going" && !introducing && "arrives",
                )
                .children(
                  h.h1(introduces ? words.helloTitle : greeting(clock)),
                  h.p(introduces ? words.helloConnect : words.helloAsk),
                ),
            on,
            didntLoad && EarlierFailed(h),
            groups.length === 0 && modelCard,
            groups.map((group) =>
              h.div
                .key(group.key)
                .class("exchange")
                .children(
                  group.items.flatMap((item, index) => [
                    item.key === ruled &&
                      h.div.key("new-rule").class("new-rule").children(words.threadNew),
                    drawn(item, group.items[index - 1], group.items[index + 1]),
                  ]),
                  group === last && modelCard !== false && aside("model").children(modelCard),
                ),
            ),
            at !== null &&
              (handOver !== undefined && browser?.taken !== true
                ? aside("browser").children(
                    AskCard(h, { ask: handOver, thread: at, origin: h.props.origin }),
                  )
                : browser !== null &&
                  aside("browser").children(WatchCard(h, { ...browser, working, thread: at }))),
          ),
      ),
      Composer(
        h,
        draft,
        attached,
        h.props.enterSends,
        notice,
        atLatest,
        working && draft.trim() === "" && attached.length === 0,
        offline
          ? words.threadReconnecting
          : updatedTo !== null &&
              h.span.children(
                Icon(h, Check),
                words.releaseUpdated({ version: shortVersion(updatedTo) }),
              ),
        closed,
        h.props.thread === "main" ? words.threadWrite({ name }) : words.threadReply,
        onComposer,
        model === undefined &&
          reconnectingTo === null &&
          channels.length === 0 &&
          googles.length === 0 &&
          (transcription?.problem ?? null) === null &&
          asks.length === 0 &&
          newSignIns.length === 0 &&
          release === null
          ? undefined
          : h.div.class("disconnections").children(
              at !== null &&
                PinnedAsks(h, {
                  asks,
                  newSignIns,
                  release,
                  expanded: expandedAsk,
                  toggle: (key) => ThreadViewMessage.ToggledAsk({ key }),
                  openDrawer: (ask) => ThreadViewMessage.OpenedDrawer({ ask }),
                  thread: at,
                  origin: h.props.origin,
                  clock,
                }),
              model !== undefined &&
                ModelDisconnected(h, {
                  key: `model-disconnected-${model.provider}`,
                  props: {
                    provider: model.provider,
                    others: (connections ?? []).flatMap((each) =>
                      each.kind === "model" && each.provider !== model.provider
                        ? [each.provider]
                        : [],
                    ),
                  },
                  onEmit: {
                    Reconnecting: () =>
                      ThreadViewMessage.RequestedReconnect({ connection: model.provider }),
                  },
                }),
              reconnectingTo !== null &&
                ReconnectChannel(h, {
                  channel: reconnectingTo,
                  cancel: ThreadViewMessage.CancelledChannelReconnect(),
                }),
              ...channels.map((channel) =>
                ChannelDisconnected(h, {
                  channel,
                  reconnect: ThreadViewMessage.RequestedChannelReconnect({
                    kind: channel.kind,
                    account: channel.account,
                  }),
                }),
              ),
              ...googles.map((account) => GoogleDisconnected(h, account)),
              transcription !== undefined &&
                transcription.problem !== null &&
                transcription.provider !== "local" &&
                TranscriptionStopped(h, {
                  key: "transcription-stopped",
                  props: { provider: transcription.provider, problem: transcription.problem },
                }),
            ),
      ),
      dropping && h.div.class("drop").children(h.p(words.filesDrop)),
      drawer !== null &&
        at !== null &&
        SetupDrawer(h, {
          ask: drawer.ask,
          open: drawer.open && asks.some(({ toolCallId }) => toolCallId === drawer.ask.toolCallId),
          atOnce: drawer.atOnce ?? false,
          close: ThreadViewMessage.ClosedDrawer({ atOnce: false }),
          closeAtOnce: ThreadViewMessage.ClosedDrawer({ atOnce: true }),
          thread: at,
          origin: h.props.origin,
        }),
    );
  },
});
