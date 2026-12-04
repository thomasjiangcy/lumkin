import { Command, Component, Mount, Query, UiSchema, type View } from "@effect/ui";
import { Html, HtmlCommand, Markdown, MarkdownParser } from "@effect/ui/html";
import { DateTime, Effect, Queue, Redacted, Schedule, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import {
  Ask,
  capabilityWords,
  ClaudeStatus,
  Connections,
  filesPerMessage,
  LumkinApi,
  maxUploadBytes,
  Waiting,
} from "@lumkin/api";
import { File as FilePart } from "@lumkin/api/content.ts";
import { PlainEvent } from "@lumkin/api/events.ts";

import {
  dayOf,
  exchanges,
  project,
  withConnected,
  withSent,
  type Attachment,
  type Item,
  type ToolWords,
  type Why,
} from "./conversation.ts";
import { Flame } from "./flame.ts";
import { logos } from "./logos.ts";

const Thread = Schema.Struct({
  events: Schema.Array(PlainEvent),
  waiting: Schema.Array(Waiting),
  asks: Schema.Array(Ask),
  connections: Connections,
  // False while the page can't reach Lumkin. It still has what it read before.
  connected: Schema.Boolean,
});

/**
 * The main thread, kept up to date: its events, the messages still waiting, what it asks the owner
 * to connect, and whether the model is connected. It reads them each time `/updates` says to, taking only the events after the last
 * it has. Connections are read with the thread, since a failed turn can mean a sign-in has lapsed.
 */
export class ReadMain extends Query.StreamService<ReadMain>()("conversation/ReadMain", {
  success: Thread,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        Stream.suspend(() => {
          let thread: typeof Thread.Type = {
            events: [],
            waiting: [],
            asks: [],
            connections: { model: { connected: true }, search: { connected: false } },
            connected: false,
          };
          let read = false;

          const readNew = Effect.suspend(() =>
            Effect.all([
              lumkin.threads.read({
                params: { id: "main" },
                query: { after: thread.events.at(-1)?.id ?? 0 },
              }),
              lumkin.connections.list(),
            ]),
          ).pipe(
            Effect.map(([{ events, waiting, asks }, connections]) => {
              read = true;
              thread = {
                events: [...thread.events, ...events],
                waiting,
                asks,
                connections,
                connected: true,
              };
              return thread;
            }),
          );

          // Only the main thread can change for now, so any thread that changed is read as main.
          const listening = Stream.unwrap(lumkin.updates.listen()).pipe(
            Stream.mapEffect(() => readNew),
          );

          // Without a read to show, there's nothing to say about the connection either.
          const lost = Effect.sync(() => (thread = { ...thread, connected: false })).pipe(
            Stream.fromEffect,
            Stream.filter(() => read),
          );

          return listening.pipe(
            // The session has ended, so the owner signs in again.
            Stream.catchTag("Unauthorized", () =>
              Stream.fromEffect(Effect.sync(() => location.replace("/sign-in"))).pipe(
                Stream.drain,
                Stream.concat(Stream.never),
              ),
            ),
            // Lost or never reached: say so, wait a moment, and listen again.
            Stream.catchCause(() => Stream.empty),
            Stream.concat(lost),
            Stream.concat(Stream.drain(Stream.fromEffect(Effect.sleep("2 seconds")))),
            Stream.forever,
          );
        });
    }),
  );
}

/** Who the model comes from. The owner picks one before connecting it. */
const Provider = Schema.Literals(["openai", "anthropic"]);
type Provider = typeof Provider.Type;

const providerNames: Readonly<Record<Provider, string>> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
};

/** A file attached to the message being written. */
const Attached = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  // A picture's own pixels, shown while it's attached.
  preview: Schema.NullOr(Schema.String),
  // How much of it the server has, from 0 to 1, until it has it all.
  progress: Schema.NullOr(Schema.Finite),
  hash: Schema.NullOr(Schema.String),
  // Why it couldn't be attached, such as being too large.
  failure: Schema.NullOr(Schema.String),
});
type Attached = typeof Attached.Type;

// Something to send, and nothing still on its way up or turned down.
const canSend = (draft: string, attached: ReadonlyArray<Attached>) =>
  (draft.trim() !== "" || attached.length > 0) &&
  attached.every((file) => file.hash !== null && file.failure === null);

export const ConversationPageMessage = UiSchema.TaggedEnum({
  ClickedTool: { key: Schema.String },
  UpdatedDraft: { text: Schema.String },
  RemovedFile: { key: Schema.String },
  PickedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  DraggedFilesIn: {},
  DraggedFilesOut: {},
  ShowedPreview: { key: Schema.String, url: Schema.String },
  UploadProgressed: { key: Schema.String, progress: Schema.Finite },
  Uploaded: { key: Schema.String, hash: Schema.String },
  FailedUpload: { key: Schema.String, failure: Schema.String },
  RequestedSend: {},
  SucceededSendMessage: { key: Schema.String, queueId: Schema.Int, time: Schema.Number },
  FailedSendMessage: { key: Schema.String, text: Schema.String },
  ScrolledConversation: { atLatest: Schema.Boolean },
  Waited: { key: Schema.String, seconds: Schema.Int },
  ClickedJumpToLatest: {},
  RequestedStop: {},
  FinishedStop: { stopped: Schema.Boolean },
  RequestedSignIn: {},
  GotSignInLink: { url: Schema.String },
  UpdatedSignInAnswer: { text: Schema.String },
  RequestedFinishSignIn: {},
  FailedSignIn: {},
  FailedSignInLink: {},
  SignedIn: {},
  RequestedCancelSignIn: {},
  PickedProvider: { provider: Provider },
  RequestedProviders: {},
  RequestedKey: {},
  UpdatedKey: { text: Schema.String },
  RequestedConnectKey: {},
  ConnectedKey: {},
  FailedKey: {},
  RequestedCancelKey: {},
  RequestedCheckClaude: {},
  CheckedClaude: { signedIn: Schema.Boolean, plan: Schema.NullOr(Schema.String) },
  FailedCheckClaude: {},
  DownloadingClaude: { received: Schema.Number, total: Schema.NullOr(Schema.Number) },
  WaitedForClaudeDownload: {},
  FailedClaudeDownload: {},
  RequestedRetryClaudeDownload: {},
  RequestedClaudeSignIn: {},
  ClosedClaudeSignIn: { code: Schema.Int },
  RequestedCancelClaudeSignIn: {},
  RequestedUseClaude: {},
  UsedClaude: {},
  FailedUseClaude: {},
  WaitedToWelcome: {},
  Welcomed: {},
  RequestedReconnect: { claude: Schema.Boolean },
  UpdatedSearchKey: { text: Schema.String },
  RequestedConnectSearch: { key: Schema.String, toolCallId: Schema.String },
  ConnectedSearch: {},
  FailedSearchKey: { failure: Schema.Literals(["refused", "unavailable", "failed"]) },
  RequestedDecline: { toolCallIds: Schema.Array(Schema.String) },
  FinishedDecline: { declined: Schema.Boolean },
});

/** Sends what the owner wrote to the main thread, where it waits for a worker to take it in. */
export class SendMessage extends Command.Service<SendMessage>()("conversation/SendMessage", {
  // The key it's shown under on the page, what it says, and the files it has.
  args: { key: Schema.String, text: Schema.String, files: Schema.Array(FilePart) },
  success: ConversationPageMessage,
  // One at a time, so messages arrive in the order they were sent.
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ key: shown, text, files }) => {
        // The same key on each try, so a message whose answer was lost isn't added twice.
        const key = crypto.randomUUID();

        return lumkin.threads
          .send({
            params: { id: "main" },
            headers: { "idempotency-key": key },
            payload: {
              content: [
                ...(text === "" ? [] : [{ type: "text" as const, text }]),
                ...files.map(({ hash, name }) => ({
                  type: "file" as const,
                  hash,
                  ...(name === undefined ? {} : { name }),
                })),
              ],
            },
          })
          .pipe(
            Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }),
            Effect.match({
              onSuccess: ({ id, createdAt }) =>
                ConversationPageMessage.SucceededSendMessage({
                  key: shown,
                  queueId: id,
                  time: createdAt,
                }),
              onFailure: () => ConversationPageMessage.FailedSendMessage({ key: shown, text }),
            }),
          );
      };
    }),
  );
}

const pictures = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const tooLarge = `Too large: at most ${maxUploadBytes / 1024 ** 3} GB`;

/**
 * Uploads a file attached to the message being written, saying how much is up as it goes. A
 * picture is shown from the file itself until it's up. Fetch can't tell how much of a body it has
 * sent, so this uses XMLHttpRequest.
 */
export class UploadFile extends Command.Service<UploadFile>()("conversation/UploadFile", {
  args: { key: Schema.String, file: Schema.instanceOf(File) },
  success: ConversationPageMessage,
  stream: true,
  group: ["key"],
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ key, file }) =>
      Stream.callback<typeof ConversationPageMessage.Type>(
        Effect.fnUntraced(function* (queue) {
          const request = new XMLHttpRequest();
          const say = (message: typeof ConversationPageMessage.Type) =>
            Queue.offerUnsafe(queue, message);
          const failed = (failure: string) => {
            say(ConversationPageMessage.FailedUpload({ key, failure }));
            Queue.endUnsafe(queue);
          };

          if (pictures.has(file.type)) {
            const url = URL.createObjectURL(file);
            say(ConversationPageMessage.ShowedPreview({ key, url }));
            yield* Effect.addFinalizer(() => Effect.sync(() => URL.revokeObjectURL(url)));
          }

          request.upload.addEventListener("progress", ({ loaded, total }) =>
            say(ConversationPageMessage.UploadProgressed({ key, progress: loaded / total })),
          );
          request.addEventListener("load", () => {
            if (request.status === 201) {
              say(
                ConversationPageMessage.Uploaded({ key, hash: JSON.parse(request.response).hash }),
              );
              return Queue.endUnsafe(queue);
            }
            failed(
              request.status === 413 ? tooLarge : "Couldn't upload. Remove it, and try again.",
            );
          });
          request.addEventListener("error", () =>
            failed("Couldn't upload. Check your connection, remove it, and try again."),
          );
          request.open("POST", "/files");
          request.setRequestHeader("content-type", file.type || "application/octet-stream");
          request.send(file);

          yield* Effect.addFinalizer(() => Effect.sync(() => request.abort()));
        }),
      ),
    ),
  );
}

/** Stops what Lumkin is doing in the main thread, at once. Messages still waiting are kept. */
export class StopTurn extends Command.Service<StopTurn>()("conversation/StopTurn", {
  success: ConversationPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.threads.stop({ params: { id: "main" } }).pipe(
          Effect.match({
            onSuccess: () => ConversationPageMessage.FinishedStop({ stopped: true }),
            onFailure: () => ConversationPageMessage.FinishedStop({ stopped: false }),
          }),
        );
    }),
  );
}

/** Asks the server where the owner signs in to ChatGPT. Each link works once. */
export class StartSignIn extends Command.Service<StartSignIn>()("conversation/StartSignIn", {
  success: ConversationPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.signInToChatGpt().pipe(
          Effect.match({
            onSuccess: ({ url }) => ConversationPageMessage.GotSignInLink({ url }),
            onFailure: () => ConversationPageMessage.FailedSignInLink(),
          }),
        );
    }),
  );
}

/** Finishes signing in to ChatGPT, with the address the owner's browser ended up on. */
export class FinishSignIn extends Command.Service<FinishSignIn>()("conversation/FinishSignIn", {
  args: { address: Schema.String },
  success: ConversationPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ address }) =>
        lumkin.connections.finishChatGpt({ payload: { address: Redacted.make(address) } }).pipe(
          Effect.match({
            onSuccess: () => ConversationPageMessage.SignedIn(),
            onFailure: () => ConversationPageMessage.FailedSignIn(),
          }),
        );
    }),
  );
}

/** Connects the model with a provider's API key. Nothing checks it: the first call shows if it works. */
export class ConnectKey extends Command.Service<ConnectKey>()("conversation/ConnectKey", {
  args: { provider: Provider, key: Schema.String },
  success: ConversationPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ provider, key }) => {
        const payload = { key: Redacted.make(key.trim()) };

        return (
          provider === "openai"
            ? lumkin.connections.connectOpenAi({ payload })
            : lumkin.connections.connectAnthropic({ payload })
        ).pipe(
          Effect.match({
            onSuccess: () => ConversationPageMessage.ConnectedKey(),
            onFailure: () => ConversationPageMessage.FailedKey(),
          }),
        );
      };
    }),
  );
}

/** Connects web search with a Parallel key, which the server tries first. Searches waiting on it go on. */
export class ConnectSearch extends Command.Service<ConnectSearch>()("conversation/ConnectSearch", {
  args: { key: Schema.String },
  success: ConversationPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ key }) =>
        lumkin.connections.connectParallel({ payload: { key: Redacted.make(key.trim()) } }).pipe(
          Effect.match({
            onSuccess: () => ConversationPageMessage.ConnectedSearch(),
            onFailure: (error) =>
              ConversationPageMessage.FailedSearchKey({
                failure:
                  error._tag === "BadRequest"
                    ? "refused"
                    : error._tag === "ServiceUnavailable"
                      ? "unavailable"
                      : "failed",
              }),
          }),
        );
    }),
  );
}

/** Goes on without what the calls asked for. One answered already counts. */
export class DeclineAsks extends Command.Service<DeclineAsks>()("conversation/DeclineAsks", {
  args: { toolCallIds: Schema.Array(Schema.String) },
  success: ConversationPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ toolCallIds }) =>
        Effect.forEach(toolCallIds, (toolCallId) =>
          lumkin.threads
            .decline({ params: { id: "main", toolCallId } })
            .pipe(Effect.catchTag("NotFound", () => Effect.void)),
        ).pipe(
          Effect.match({
            onSuccess: () => ConversationPageMessage.FinishedDecline({ declined: true }),
            onFailure: () => ConversationPageMessage.FinishedDecline({ declined: false }),
          }),
        );
    }),
  );
}

/** What the page hears of the Claude Code on Lumkin's machine, or of its download. */
const heardOf = (status: typeof ClaudeStatus.Type) => {
  switch (status._tag) {
    case "Ready":
      return ConversationPageMessage.CheckedClaude({
        signedIn: status.signedIn,
        plan: status.plan,
      });
    case "Downloading":
      return ConversationPageMessage.DownloadingClaude({
        received: status.received,
        total: status.total,
      });
    case "DownloadFailed":
      return ConversationPageMessage.FailedClaudeDownload();
  }
};

/**
 * Asks whether the Claude Code on Lumkin's machine is signed in to a plan. A release downloads it
 * the first time, and answers how that's going.
 */
export class CheckClaude extends Command.Service<CheckClaude>()("conversation/CheckClaude", {
  success: ConversationPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.claudeStatus().pipe(
          Effect.match({
            onSuccess: heardOf,
            onFailure: () => ConversationPageMessage.FailedCheckClaude(),
          }),
        );
    }),
  );
}

/** Downloads Claude Code again, after its download failed. */
export class RetryClaudeDownload extends Command.Service<RetryClaudeDownload>()(
  "conversation/RetryClaudeDownload",
  { success: ConversationPageMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.retryClaudeDownload().pipe(
          Effect.match({
            onSuccess: heardOf,
            onFailure: () => ConversationPageMessage.FailedClaudeDownload(),
          }),
        );
    }),
  );
}

/** Waits before asking again how Claude Code's download is going. */
export const WaitForClaudeDownload = Command.make("WaitForClaudeDownload", {}, () =>
  Effect.as(Effect.sleep(2000), ConversationPageMessage.WaitedForClaudeDownload()),
);

/** Makes the owner's Claude plan the model, through the Claude Code signed in on Lumkin's machine. */
export class UseClaude extends Command.Service<UseClaude>()("conversation/UseClaude", {
  success: ConversationPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.connectClaude({ payload: {} }).pipe(
          Effect.match({
            onSuccess: () => ConversationPageMessage.UsedClaude(),
            onFailure: () => ConversationPageMessage.FailedUseClaude(),
          }),
        );
    }),
  );
}

/** Waits a moment while the page says the model is connected. */
export const WaitToWelcome = Command.make("WaitToWelcome", { args: { ms: Schema.Int } }, ({ ms }) =>
  Effect.as(Effect.sleep(ms), ConversationPageMessage.WaitedToWelcome()),
);

/**
 * Claude Code's own sign-in, running on Lumkin's machine, shown in a terminal: what it prints comes
 * here as it is, and what's typed goes back. Ends with the socket's close code once it's over.
 */
export const ClaudeSignIn = Mount.make("ClaudeSignIn", {}, (element: HTMLElement) =>
  Effect.callback<number>((resume) => {
    let socket: WebSocket | undefined;
    let terminal: { destroy(): void } | undefined;

    // A tap opens a link, not only Cmd- or Ctrl-click, so it works on a phone.
    const openLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link instanceof HTMLAnchorElement) {
        event.preventDefault();
        event.stopPropagation();
        window.open(link.href, "_blank", "noopener,noreferrer");
      }
    };
    element.addEventListener("click", openLink, true);

    // Loaded only now, so the page stays small for everyone else.
    Promise.all([import("@wterm/dom"), import("@wterm/ghostty")])
      .then(async ([{ WTerm }, { GhosttyCore }]) => {
        const send = (message: object) => {
          if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
        };
        const term = new WTerm(element, {
          core: await GhosttyCore.load(),
          autoResize: true,
          onData: (input) => send({ input }),
          onResize: (columns, rows) => send({ columns, rows }),
        });
        terminal = term;
        await term.init();
        const scheme = location.protocol === "https:" ? "wss" : "ws";
        const query = `columns=${term.cols}&rows=${term.rows}`;
        socket = new WebSocket(`${scheme}://${location.host}/connections/claude/sign-in?${query}`);
        socket.binaryType = "arraybuffer";
        socket.addEventListener("message", (event) => term.write(event.data));
        socket.addEventListener("close", (event) => resume(Effect.succeed(event.code)));
        term.focus();
      })
      .catch(() => resume(Effect.succeed(4000)));

    return Effect.sync(() => {
      element.removeEventListener("click", openLink, true);
      socket?.close();
      terminal?.destroy();
    });
  }),
);

/**
 * Takes the model card away once it has said it's connected. It's drawn where it was, out of the
 * way, as it fades, while the greeting above it slides down into its place.
 */
export const CardLeaves = Mount.make(
  "CardLeaves",
  { args: { going: Schema.Boolean } },
  (card: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const column = card.parentElement;
      const hello = column?.querySelector<HTMLElement>(":scope > .hello") ?? null;
      // Read before anything changes, which is while it isn't going yet.
      let at = card.getBoundingClientRect();
      let before = hello?.getBoundingClientRect().top ?? 0;

      yield* Stream.runForEach(
        Stream.takeUntil(changes, ({ going }) => going),
        ({ going }) =>
          Effect.sync(() => {
            if (!going) {
              at = card.getBoundingClientRect();
              before = hello?.getBoundingClientRect().top ?? 0;
            }
          }),
      );

      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      // It travels further than anything else on the page, so it eases in as well as out.
      const settle = "cubic-bezier(0.45, 0, 0.2, 1)";
      const moves = still ? 1 : 620;
      let by = 0;

      if (column !== null && hello !== null) {
        const inside = column.getBoundingClientRect();
        column.style.position = "relative";
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => column.style.removeProperty("position")),
        );
        Object.assign(card.style, {
          position: "absolute",
          top: `${at.top - inside.top}px`,
          left: `${at.left - inside.left}px`,
          width: `${at.width}px`,
          boxSizing: "border-box",
          margin: "0",
          // Its way in holds its opacity and transform, so it ends for these to move.
          animation: "none",
        });
        by = before - hello.getBoundingClientRect().top;
        if (!still) {
          hello.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
            duration: moves,
            easing: settle,
          });
        }
      }

      card.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: still ? 1 : 340,
        easing: ease,
        fill: "forwards",
      });
      if (!still) {
        card.animate(
          [{ transform: "none" }, { transform: `translateY(${-by * 0.35}px) scale(0.98)` }],
          { duration: moves, easing: settle, fill: "forwards" },
        );
      }
      yield* Effect.sleep(moves);
    }),
);

// How close to the end still counts as at the latest, in pixels.
const near = 24;
const ease = "cubic-bezier(0.22, 0.9, 0.3, 1)";

/**
 * Keeps the conversation at the latest. It opens there, and follows what arrives while it's
 * there. A message sent here glides to the top as soon as it's sent, with room below for what
 * comes of it, and stays put while that arrives. Whatever arrives rises in. It reports whether
 * the latest is in view, for the button that jumps there.
 */
/** The seconds since the line it's on appeared. */
export const Counting = Mount.makeStream("Counting", {}, () =>
  Stream.fromSchedule(Schedule.spaced("1 second")).pipe(Stream.map((count) => count + 1)),
);

/** Files pasted into the message box. A paste of only text goes into the box as usual. */
export const PastedFiles = Mount.makeStream("PastedFiles", {}, (box: HTMLElement) =>
  Stream.callback<ReadonlyArray<File>>(
    Effect.fnUntraced(function* (queue) {
      const pasted = (event: ClipboardEvent) => {
        const files = [...(event.clipboardData?.files ?? [])];

        if (files.length > 0) {
          event.preventDefault();
          Queue.offerUnsafe(queue, files);
        }
      };

      box.addEventListener("paste", pasted);
      yield* Effect.addFinalizer(() => Effect.sync(() => box.removeEventListener("paste", pasted)));
    }),
  ),
);

export const FollowLatest = Mount.makeStream(
  "FollowLatest",
  // The key of the exchange that has room below it, once there is one.
  { args: { room: Schema.NullOr(Schema.String) } },
  (scroller: HTMLElement, _args, changes) =>
    Stream.callback<boolean>(
      Effect.fnUntraced(function* (queue) {
        const column = scroller.querySelector<HTMLElement>(":scope > .column");
        if (column === null) {
          return;
        }
        const still = matchMedia("(prefers-reduced-motion: reduce)");
        const roomed = () => column.querySelector<HTMLElement>(":scope > .room");
        const topOf = (element: HTMLElement) =>
          scroller.scrollTop +
          element.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top;
        const distance = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;

        let stuck = true;
        let atLatest = true;
        let room: string | null = null;
        // Gliding to a message sent here, and where to.
        let gliding = false;
        let headed = 0;

        const report = () => {
          const now = gliding || distance() < near;
          if (now !== atLatest) {
            atLatest = now;
            Queue.offerUnsafe(queue, now);
          }
        };
        const settle = () => {
          gliding = false;
          stuck = distance() < near;
          report();
        };
        const glide = (top: number) => {
          headed = Math.min(top, scroller.scrollHeight - scroller.clientHeight);
          if (Math.abs(scroller.scrollTop - headed) < 1) {
            return settle();
          }
          gliding = true;
          scroller.scrollTo({ top: headed, behavior: still.matches ? "instant" : "smooth" });
        };
        // A glide ends where it was headed, or when the owner takes over. Not every browser says
        // when a scroll has ended.
        const onScroll = () => {
          if (!gliding || Math.abs(scroller.scrollTop - headed) < 1) {
            settle();
          }
        };
        // Follows only once the owner has read on past the message that has room.
        const follow = () => {
          const group = roomed();
          if (stuck && !gliding && (group === null || scroller.scrollTop > topOf(group) + 1)) {
            scroller.scrollTop = scroller.scrollHeight;
          }
          if (!gliding) {
            report();
          }
        };
        const rise = (records: ReadonlyArray<MutationRecord>) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              const parent = node.parentElement;
              if (
                node instanceof HTMLElement &&
                (parent === column || parent?.parentElement === column)
              ) {
                node.animate(
                  [
                    { opacity: 0, transform: still.matches ? "none" : "translateY(0.5rem)" },
                    { opacity: 1, transform: "none" },
                  ],
                  { duration: 420, easing: ease },
                );
              }
            }
          }
        };

        scroller.scrollTop = scroller.scrollHeight;
        const resized = new ResizeObserver(follow);
        resized.observe(column);
        resized.observe(scroller);
        const arrived = new MutationObserver(rise);
        arrived.observe(column, { childList: true, subtree: true });
        const takeOver = ["wheel", "touchstart", "keydown", "scrollend"];
        scroller.addEventListener("scroll", onScroll, { passive: true });
        takeOver.forEach((type) => scroller.addEventListener(type, settle, { passive: true }));

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            resized.disconnect();
            arrived.disconnect();
            scroller.removeEventListener("scroll", onScroll);
            takeOver.forEach((type) => scroller.removeEventListener(type, settle));
          }),
        );

        // Starts in the same frame as the message appears, which is as soon as it's sent.
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            const group = roomed();
            if (args.room !== null && args.room !== room && group !== null) {
              glide(topOf(group));
            }
            room = args.room;
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

// The column, whose end is the latest.
export const latest = Html.ref("latest", "div");

/** Where and when the page was opened. */
interface Clock {
  readonly now: number;
  readonly timeZone: string;
}

const zoned = (time: number, { timeZone }: Clock) => DateTime.makeZonedUnsafe(time, { timeZone });

const dayLabel = (day: number, clock: Clock) => {
  // A day with a change to or from summer time is an hour shorter or longer.
  const ago = Math.round((dayOf(clock.now, clock.timeZone) - day) / 86_400_000);

  return ago === 0
    ? "Today"
    : ago === 1
      ? "Yesterday"
      : DateTime.format(zoned(day, clock), { weekday: "long", day: "numeric", month: "long" });
};

const timeOf = (time: number, clock: Clock) =>
  DateTime.format(zoned(time, clock), { hour: "numeric", minute: "2-digit" });

/** When something resets: today, later this week, or further off. */
const resetsAt = (time: number, clock: Clock) => {
  const days = Math.round(
    (dayOf(time, clock.timeZone) - dayOf(clock.now, clock.timeZone)) / 86_400_000,
  );
  const at = `at ${timeOf(time, clock)}`;

  return days <= 0
    ? at
    : days < 7
      ? `on ${DateTime.format(zoned(time, clock), { weekday: "long" })} ${at}`
      : `on ${DateTime.format(zoned(time, clock), { day: "numeric", month: "long" })} ${at}`;
};

const greeting = (clock: Clock) => {
  const hour = DateTime.getPart(zoned(clock.now, clock), "hour");

  return hour >= 5 && hour < 12
    ? "Good morning."
    : hour >= 12 && hour < 18
      ? "Good afternoon."
      : "Good evening.";
};

// Each reply is parsed once. Markdown the parser won't take is shown as it was written.
const parsed = new Map<string, Markdown.Document>();
const documentOf = (text: string) => {
  let document = parsed.get(text);
  if (document === undefined) {
    try {
      document = MarkdownParser.parseMarkdown(text);
    } catch {
      document = MarkdownParser.parseMarkdown("");
    }
    parsed.set(text, document);
  }
  return document;
};

type H = Html.H<typeof ConversationPageMessage.Type>;

const Chevron = (h: H) =>
  h.svg
    .class("chevron")
    .attrs({ viewBox: "0 0 12 12", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M4.5 2.5 8 6l-3.5 3.5",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

const Words = (h: H, words: ToolWords, done: boolean) =>
  h.span
    .class("words")
    .children(
      done ? words.did : words.doing,
      words.code !== undefined && " ",
      words.code !== undefined && h.code(words.code),
    );

const Said = (h: H, text: string) => {
  const document = documentOf(text);

  return document.blocks.length === 0 ? h.p(text) : Markdown.viewBlocks(h, document);
};

const lasted = (seconds: number) =>
  seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

/** Lumkin's flame while it waits on the model, and once that's slow, for how long. */
const Thinking = (
  h: H,
  key: string,
  waited: { readonly key: string; readonly seconds: number } | null,
) => {
  const seconds = waited?.key === key ? waited.seconds : 0;

  return h.div
    .key(key)
    .class("pending")
    .onMount(
      Counting().pipe(Mount.map((seconds) => ConversationPageMessage.Waited({ key, seconds }))),
    )
    .children(Flame(h), h.span.children("Thinking", seconds >= 5 && ` · ${lasted(seconds)}`));
};

const Line = (h: H, item: Item, clock: Clock, open: ReadonlyArray<string>) => {
  switch (item.kind) {
    case "day":
      return h.div.key(item.key).class("day").children(dayLabel(item.day, clock));
    case "you":
      return h.div
        .key(item.key)
        .class("you")
        .children(
          item.files.length > 0 &&
            h.div.class("sent-files").children(item.files.map((file) => SentFile(h, file))),
          (item.text !== "" || item.files.length === 0) &&
            h.div
              .class("bubble", "paper")
              .children(item.time !== null && h.time.children(timeOf(item.time, clock)), item.text),
        );
    case "said":
      return h.div.key(item.key).class("said").children(Said(h, item.text));
    // Opens like a tool line. Under a heading alone, there's nothing more to show.
    case "thought": {
      const more = item.text !== "";
      const isOpen = more && open.includes(item.key);

      return h.div
        .key(item.key)
        .class("tool", "thought", more && "opens", isOpen && "open")
        .children(
          h.button
            .class("tool-head")
            .attrs({ type: "button", "aria-expanded": String(isOpen) })
            .disabled(!more)
            .on("click", ConversationPageMessage.ClickedTool({ key: item.key }))
            .children(h.span.class("label").children(item.heading ?? "Thought"), Chevron(h)),
          isOpen && h.div.class("thought-text").children(Said(h, item.text)),
        );
    }
    case "tool": {
      const done = item.state === "done";
      const stopped = item.state === "stopped";
      const skipped = item.state === "skipped";
      // Before it's done, there's only the line itself to read in full.
      const opens = done || (item.words.code ?? "") !== "";
      const isOpen = opens && open.includes(item.key);

      return h.div
        .key(item.key)
        .class(
          "tool",
          (item.state === "asked" || item.state === "running") && "running",
          opens && "opens",
          isOpen && "open",
        )
        .children(
          h.button
            .class("tool-head")
            .attrs({ type: "button", "aria-expanded": String(isOpen) })
            .disabled(!opens)
            .on("click", ConversationPageMessage.ClickedTool({ key: item.key }))
            .children(
              h.span
                .class("label")
                .children(
                  Words(h, item.words, done),
                  item.failed && h.span.class("flag").children(" · failed"),
                  stopped && h.span.class("aside").children(" · stopped"),
                  skipped && h.span.class("aside").children(" · skipped"),
                ),
              Chevron(h),
            ),
          isOpen && done && h.pre.class("tool-output").children(item.output),
        );
    }
    case "connected":
      return h.p
        .key(item.key)
        .class("connected-line")
        .attr("role", "status")
        .children(Check(h), `Connected ${capabilityWords[item.capability]}, with Parallel`);
    // Drawn by the page, which holds what's typed into it, and how long Lumkin has been thinking.
    case "ask":
    case "pending":
      return null;
    case "failed":
      return h.p
        .key(item.key)
        .class("failed")
        .children(...Failure(h, item.why, clock));
    case "stopped":
      return h.p.key(item.key).class("stopped").children("Stopped.");
  }
};

const modelName = ({ api, provider }: Why) =>
  api === "claude-code"
    ? "Claude"
    : provider === "openai" || provider === "anthropic"
      ? providerNames[provider]
      : provider;

/** What went wrong, then what the owner can do about it. */
const Failure = (h: H, why: Why | null, clock: Clock) => {
  const tryAgain = "Send a message to try again.";
  const after = (resetAt: number | null, otherwise: string) =>
    resetAt === null
      ? otherwise
      : `It resets ${resetsAt(resetAt, clock)}. Send a message then to carry on.`;
  const said = (
    first: string,
    ...then: View.Children<typeof ConversationPageMessage.Type, never>
  ) => [`${first} `, h.span.children(...then)];

  if (why === null) {
    return said("Lumkin couldn't finish this.", tryAgain);
  }

  const name = modelName(why);
  const plan = why.api === "claude-code";

  switch (why.reason) {
    case "QuotaExhaustedError":
      return plan
        ? said(
            "You've reached your Claude plan's usage limit.",
            after(why.resetAt, "Send a message once it resets to carry on."),
          )
        : said(
            `Your ${name} account is out of credit or over its limit.`,
            after(
              why.resetAt,
              `Check your plan or billing with ${name}, then ${tryAgain.toLowerCase()}`,
            ),
          );
    case "AuthenticationError":
      return said(
        plan
          ? "Claude Code isn't signed in to your Claude plan any more."
          : `${name} didn't accept Lumkin's connection.`,
        h.button
          .class("inline")
          .attr("type", "button")
          .on("click", ConversationPageMessage.RequestedReconnect({ claude: plan }))
          .children(plan ? "Sign in again" : "Connect it again"),
        ", then send a message to carry on.",
      );
    case "RateLimitError":
      return said(
        `${name} has had too many requests.`,
        why.resetAt === null
          ? `Wait a minute, then ${tryAgain.toLowerCase()}`
          : `It asked to wait until ${timeOf(why.resetAt, clock)}. Send a message then to try again.`,
      );
    case "InternalProviderError":
      return said(`${name} had a problem on its side.`, tryAgain);
    case "NetworkError":
      return said(`Lumkin couldn't reach ${name}.`, tryAgain);
    case "TimeoutError":
      return said(`${name} took too long to reply.`, tryAgain);
    case "ContentPolicyError":
      return said(`${name}'s content filter stopped the reply.`, "Try putting it another way.");
    default:
      return [
        ...said(`${name} couldn't answer this.`, tryAgain),
        h.span.class("said-why").children(why.message),
      ];
  }
};

/**
 * How signing in to ChatGPT goes. Lumkin may run on another machine, where OpenAI's sign-in can't
 * hand back to it by itself, so the owner brings back the address it ends on.
 */
const signInWords = {
  open: "Sign in to ChatGPT",
  answer: "You'll end up on a page that won't load. Copy its address, and paste it here.",
  placeholder: "http://127.0.0.1:1455/auth/callback?…",
};

/** A sign-in under way: the link once the server has made it, and what's pasted back. */
interface SigningIn {
  readonly url: string | null;
  readonly answer: string;
  readonly finishing: boolean;
  readonly failed: boolean;
}

const Logo = (h: H, logo: keyof typeof logos) =>
  h.svg
    .class("logo")
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(
      logos[logo].map((d) => h.path.attrs({ d, fill: "currentColor", "fill-rule": "evenodd" })),
    );

const Check = (h: H) =>
  h.svg.attrs({ viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" }).children(
    h.path.attrs({
      d: "M3.5 8.5l3 3 6-7",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );

/** Where the buttons were, once the model is connected. */
const Connected = (h: H) =>
  h.div
    .class("ask-actions")
    .children(h.span.class("connected").attr("role", "status").children(Check(h), "Connected"));

/** The key typed into the card that asks for web search, and how connecting it went. */
const SearchKey = Schema.Struct({
  key: Schema.String,
  connecting: Schema.Boolean,
  failure: Schema.NullOr(Schema.Literals(["refused", "unavailable", "failed"])),
});
type SearchKey = typeof SearchKey.Type;

const failureWords: Readonly<Record<NonNullable<SearchKey["failure"]>, string>> = {
  refused: "Parallel didn't accept that key. Copy it again from Parallel, and paste it here.",
  unavailable: "Parallel didn't answer. Try again in a moment.",
  failed: "That didn't go through. Check your connection, and try again.",
};

/**
 * Under the search that needs it, asks for a Parallel key, saying what Parallel costs. Not now goes
 * on without searching. What's typed goes to the server, never to the model.
 */
const SearchAsk = (
  h: H,
  ask: Extract<Item, { kind: "ask" }>,
  { key, connecting, failure }: SearchKey,
  declining: boolean,
) => {
  const title = `${ask.key}-title`;
  const placeholder = "Paste your Parallel API key";
  const busy = connecting || declining;

  return h.form
    .key(ask.key)
    .class("ask", "paper", failure === "refused" && "rejected")
    .attrs({ "aria-labelledby": title })
    .on(
      "submit",
      ConversationPageMessage.RequestedConnectSearch({
        key: ask.key,
        toolCallId: ask.toolCallIds[0] ?? "",
      }),
    )
    .children(
      h.p.class("ask-title").attr("id", title).children("Connect web search to look this up"),
      h.p
        .class("ask-facts")
        .children(
          "Lumkin searches with Parallel. Free to start, no card needed. Later, adding a card keeps about 5,000 searches a month free.",
        ),
      h.a
        .class("button", "ask-open")
        .attrs({ href: "https://platform.parallel.ai", target: "_blank", rel: "noreferrer" })
        .children("Get a key from Parallel", External(h)),
      h.input
        .class("ask-key")
        .attrs({
          type: "password",
          placeholder,
          "aria-label": placeholder,
          autocomplete: "off",
          spellcheck: "false",
        })
        .value(key)
        .disabled(busy)
        .on("input", ({ value }) => ConversationPageMessage.UpdatedSearchKey({ text: value })),
      failure !== null &&
        h.p.class("ask-flag").attr("role", "alert").children(failureWords[failure]),
      h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
      h.div.class("ask-actions").children(
        h.button
          .class("button", "quiet")
          .attr("type", "button")
          .disabled(busy)
          .on("click", ConversationPageMessage.RequestedDecline({ toolCallIds: ask.toolCallIds }))
          .children(declining ? "Skipping…" : "Not now"),
        h.button
          .class("button", "primary")
          .attr("type", "submit")
          .disabled(busy || key.trim() === "")
          .children(connecting ? "Connecting…" : "Connect"),
      ),
    );
};

/** Claude Code on the server: whether it's there and signed in, and the plan it's signed in to. */
type Claude = {
  readonly state:
    | "checking"
    | "downloading"
    | "download-failed"
    | "signed-out"
    | "signing-in"
    | "signed-in"
    | "connecting"
    | "unavailable"
    | "no-sign-in";
  readonly plan: string | null;
  // How much of Claude Code has come, in bytes, while it downloads.
  readonly download?: { readonly received: number; readonly total: number };
};

/** An API key being given, in place of a plan. */
interface Keying {
  readonly key: string;
  readonly connecting: boolean;
  readonly failed: boolean;
}

/**
 * Asks for a model to think with. Nothing else can happen without one, so it can't be put off. The
 * owner picks a provider first, then how to connect it: OpenAI's ChatGPT plan, or an API key.
 * Once signing in, the plan stays shown, with the steps under it.
 */
const ModelAsk = (
  h: H,
  provider: Provider | null,
  steps: SigningIn | null,
  keying: Keying | null,
  claude: Claude | null,
  done: boolean,
) => {
  const title = "model-ask-title";

  // Each step is keyed, so a new one fades in. The card keeps its key, so it doesn't rise again.
  if (provider === null) {
    return h.form
      .key("model-ask")
      .class("ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        h.div
          .key("providers")
          .class("step")
          .children(
            h.p.class("ask-title").attr("id", title).children("Which provider should Lumkin use?"),
            h.div
              .class("providers")
              .children(
                ProviderChoice(h, "openai", "ChatGPT plan or API key"),
                ProviderChoice(h, "anthropic", "Claude plan or API key"),
              ),
          ),
      );
  }

  if (keying !== null) {
    return KeyAsk(h, title, provider, keying, done);
  }

  if (provider === "anthropic" && claude !== null) {
    return ClaudeAsk(h, title, claude, done);
  }

  const plan = h.div
    .class("plan")
    .children(Logo(h, "openai"), h.span.class("plan-name").children("ChatGPT"));

  return h.form
    .key("model-ask")
    .class("ask", "paper", steps?.failed && "rejected")
    .attrs({ "aria-labelledby": title })
    .on(
      "submit",
      steps === null
        ? ConversationPageMessage.RequestedSignIn()
        : ConversationPageMessage.RequestedFinishSignIn(),
    )
    .children(
      h.div
        .key("openai")
        .class("step")
        .children(
          AskHead(
            h,
            title,
            "Sign in with a plan you already have",
            // Signing in has its own way back, under it.
            steps === null && ConversationPageMessage.RequestedProviders(),
          ),
          steps === null
            ? h.div
                .class("ask-row")
                .children(
                  plan,
                  h.button.class("button", "primary").attr("type", "submit").children("Sign in"),
                )
            : [h.div.class("ask-row").children(plan), ...SignInSteps(h, steps, done)],
          steps === null &&
            h.button
              .class("ask-other")
              .attr("type", "button")
              .on("click", ConversationPageMessage.RequestedKey())
              .children("Or use an OpenAI API key"),
        ),
    );
};

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

const claudeStatus: Readonly<Record<Claude["state"], string>> = {
  checking: "Checking Claude Code…",
  downloading: "Downloading Claude Code…",
  "download-failed": "Couldn't download Claude Code",
  "signed-out": "Claude Code here isn't signed in",
  "signing-in": "Signing in to Claude Code here",
  "signed-in": "Signed in to Claude Code here",
  connecting: "Signed in to Claude Code here",
  unavailable: "Couldn't check Claude Code",
  "no-sign-in": "Couldn't open Claude Code's sign-in",
};

/** Claude's plan, through the Claude Code on the server, which keeps its own sign-in. */
const ClaudeAsk = (h: H, title: string, claude: Claude, done: boolean) => {
  const signingIn = claude.state === "signing-in";
  const flagged =
    claude.state === "unavailable" ||
    claude.state === "no-sign-in" ||
    claude.state === "download-failed";
  const download = claude.state === "downloading" ? claude.download : undefined;
  const plan = h.div.class("plan").children(
    Logo(h, "anthropic"),
    h.span.class("plan-text").children(
      h.span.class("plan-name").children(claude.plan ?? "Claude"),
      h.span
        .class("plan-status", flagged && "flagged")
        .attr("role", "status")
        .children(
          download === undefined
            ? claudeStatus[claude.state]
            : `Downloading Claude Code · ${megabytes(download.received)} of ${megabytes(download.total)} MB`,
        ),
    ),
  );
  const action =
    claude.state === "downloading"
      ? h.progress.class("download").attrs({
          max: String(download?.total ?? 1),
          ...(download === undefined ? {} : { value: String(download.received) }),
          "aria-label": "Claude Code's download",
        })
      : claude.state === "unavailable" || claude.state === "download-failed"
        ? h.button
            .class("button")
            .attr("type", "button")
            .on(
              "click",
              claude.state === "unavailable"
                ? ConversationPageMessage.RequestedCheckClaude()
                : ConversationPageMessage.RequestedRetryClaudeDownload(),
            )
            .children("Try again")
        : claude.state === "no-sign-in"
          ? h.button
              .class("button")
              .attr("type", "button")
              .on("click", ConversationPageMessage.RequestedClaudeSignIn())
              .children("Try again")
          : claude.state === "signed-out"
            ? h.button
                .class("button", "primary")
                .attr("type", "button")
                .on("click", ConversationPageMessage.RequestedClaudeSignIn())
                .children("Sign in")
            : (claude.state === "signed-in" || claude.state === "connecting") &&
              !done &&
              h.button
                .class("button", "primary")
                .attr("type", "button")
                .disabled(claude.state === "connecting")
                .on("click", ConversationPageMessage.RequestedUseClaude())
                .children(claude.state === "connecting" ? "Connecting…" : "Use it");

  return h.form
    .key("model-ask")
    .class("ask", "paper")
    .attrs({ "aria-labelledby": title })
    .children(
      h.div
        .key("anthropic")
        .class("step")
        .children(
          AskHead(
            h,
            title,
            "Sign in with a plan you already have",
            !signingIn && !done && ConversationPageMessage.RequestedProviders(),
            claude.state === "connecting",
          ),
          h.div.class("ask-row").children(plan, action),
          claude.state === "downloading" &&
            h.p
              .class("ask-note")
              .children("Only the first time, about 140 MB. Lumkin keeps it with its own data."),
          claude.state === "download-failed" &&
            h.p
              .class("ask-note")
              .children(
                "Lumkin gets it from Anthropic, at downloads.claude.ai. Check that this server can reach it.",
              ),
          done && Connected(h),
          claude.state === "signed-out" &&
            h.p
              .class("ask-note")
              .children(
                "Sign in opens Claude Code's own sign-in, running on your server. What you type there goes to Claude Code, and Lumkin keeps none of it.",
              ),
          signingIn && [
            h.div
              .key("claude-sign-in")
              .class("terminal")
              .attr("aria-label", "Claude Code's sign-in")
              .onMount(
                ClaudeSignIn().pipe(
                  Mount.map((code) => ConversationPageMessage.ClosedClaudeSignIn({ code })),
                ),
              ),
            h.div
              .class("ask-actions")
              .children(
                h.button
                  .class("button", "quiet")
                  .attr("type", "button")
                  .on("click", ConversationPageMessage.RequestedCancelClaudeSignIn())
                  .children("Cancel"),
              ),
          ],
          !signingIn &&
            !done &&
            h.button
              .class("ask-other")
              .attr("type", "button")
              .disabled(claude.state === "connecting")
              .on("click", ConversationPageMessage.RequestedKey())
              .children("Or use an Anthropic API key"),
        ),
    );
};

/** A provider, pressed whole: its mark, its name and the ways it connects. */
const ProviderChoice = (h: H, provider: Provider, ways: string) =>
  h.button
    .class("provider")
    .attr("type", "button")
    .on("click", ConversationPageMessage.PickedProvider({ provider }))
    .children(
      Logo(h, provider),
      h.span.class("provider-text").children(
        h.span.class("provider-name").children(providerNames[provider]),
        // Read as two words, not one. In the flex row, it takes no room.
        " ",
        h.span.class("provider-ways").children(ways),
      ),
      Arrow(h, "M6 3.5 10.5 8 6 12.5"),
    );

/** The card's title, with a way back a step before it when there is one. */
const AskHead = (
  h: H,
  id: string,
  title: string,
  back: typeof ConversationPageMessage.Type | false,
  disabled = false,
) =>
  h.div
    .class("ask-head")
    .children(
      back !== false &&
        h.button
          .class("ask-back")
          .attrs({ type: "button", "aria-label": "Back" })
          .disabled(disabled)
          .on("click", back)
          .children(Arrow(h, "M10 3.5 5.5 8 10 12.5")),
      h.p.class("ask-title").attr("id", id).children(title),
    );

/** What's typed goes to the server, never to the model. */
const KeyAsk = (h: H, title: string, provider: Provider, keying: Keying, done: boolean) => {
  const name = providerNames[provider];
  const placeholder = `Paste your ${name} API key`;

  return h.form
    .key("model-ask")
    .class("ask", "paper", keying.failed && "rejected")
    .attrs({ "aria-labelledby": title })
    .on("submit", ConversationPageMessage.RequestedConnectKey())
    .children(
      h.div
        .key(`${provider}-key`)
        .class("step")
        .children(
          AskHead(
            h,
            title,
            `Give Lumkin an ${name} API key`,
            !done && ConversationPageMessage.RequestedCancelKey(),
            keying.connecting,
          ),
          keying.failed &&
            h.p
              .class("ask-flag")
              .attr("role", "alert")
              .children("That didn't go through. Check your connection, and try again."),
          h.input
            .class("ask-key")
            .attrs({
              type: "password",
              placeholder,
              "aria-label": placeholder,
              autocomplete: "off",
              spellcheck: "false",
            })
            .value(keying.key)
            .disabled(keying.connecting)
            .on("input", ({ value }) => ConversationPageMessage.UpdatedKey({ text: value })),
          h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
          done
            ? Connected(h)
            : h.div.class("ask-actions").children(
                h.button
                  .class("button", "primary")
                  .attr("type", "submit")
                  .disabled(keying.connecting || keying.key.trim() === "")
                  .children(keying.connecting ? "Connecting…" : "Connect"),
              ),
        ),
    );
};

/** The plan's page opens in a new tab, and what it ends on comes back here. */
const SignInSteps = (h: H, signingIn: SigningIn, done: boolean) => {
  const words = signInWords;
  const ready = signingIn.url !== null && !signingIn.finishing;

  return [
    signingIn.failed &&
      h.p
        .class("ask-flag")
        .attr("role", "alert")
        .children(`That didn't work. ${words.open} again, and paste what it ends on.`),
    h.ol.class("steps").children(
      h.li.children(
        signingIn.url === null
          ? h.span.class("button", "ask-open", "waiting").children("Getting a link…")
          : h.a
              .class("button", "ask-open")
              .attrs({ href: signingIn.url, target: "_blank", rel: "noreferrer" })
              .children(words.open, External(h)),
      ),
      h.li.children(
        h.p.class("ask-note").children(words.answer),
        h.input
          .class("ask-key")
          .attrs({
            type: "text",
            placeholder: words.placeholder,
            "aria-label": words.placeholder,
            autocomplete: "off",
            autocapitalize: "off",
            spellcheck: "false",
          })
          .value(signingIn.answer)
          .disabled(!ready)
          .on("input", ({ value }) => ConversationPageMessage.UpdatedSignInAnswer({ text: value })),
      ),
    ),
    done
      ? Connected(h)
      : h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(signingIn.finishing)
            .on("click", ConversationPageMessage.RequestedCancelSignIn())
            .children("Back"),
          h.button
            .class("button", "primary")
            .attr("type", "submit")
            .disabled(!ready || signingIn.answer.trim() === "")
            .children(signingIn.finishing ? "Signing in…" : "Finish"),
        ),
  ];
};

/** An arrow out of the box, for a link that opens in a new tab. */
const External = (h: H) =>
  h.svg
    .class("external")
    .attrs({ viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M6 4h6v6M12 4l-7.5 7.5",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

const Arrow = (h: H, d: string) =>
  h.svg
    .attrs({ width: "16", height: "16", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d,
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

const Square = (h: H) =>
  h.svg
    .attrs({ width: "16", height: "16", viewBox: "0 0 16 16", "aria-hidden": "true" })
    .children(
      h.rect.attrs({ x: "4", y: "4", width: "8", height: "8", rx: "1.5", fill: "currentColor" }),
    );

const up = "M8 13V3.5M3.5 7.5 8 3l4.5 4.5";
const down = "M8 3v9.5M3.5 8.5 8 13l4.5-4.5";

/** Shown while the latest is out of view, above the message box. */
const Jump = (h: H, shown: boolean) =>
  h.button
    .class("button", "jump", shown && "shown")
    .attrs({ type: "button", "aria-label": "Jump to latest", inert: shown ? undefined : "" })
    .on("click", ConversationPageMessage.ClickedJumpToLatest())
    .children(Arrow(h, down));

const sizeOf = (bytes: number) =>
  bytes < 1000
    ? `${bytes} B`
    : bytes < 1_000_000
      ? `${Math.round(bytes / 1000)} KB`
      : `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;

const kindOf = (mediaType: string, name: string | undefined) => {
  const extension = name?.includes(".") ? name.split(".").at(-1)?.toUpperCase() : undefined;

  return mediaType === "application/pdf"
    ? "PDF"
    : (extension ?? (mediaType.startsWith("text/") ? "Text" : "File"));
};

const Plus = (h: H) =>
  h.svg
    .attrs({ width: "18", height: "18", viewBox: "0 0 18 18", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M9 3.5v11M3.5 9h11",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linecap": "round",
      }),
    );

const Page = (h: H) =>
  h.svg
    .attrs({ width: "16", height: "16", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M9 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V6L9 2Zm0 0v4h4",
        stroke: "currentColor",
        "stroke-width": "1.3",
        "stroke-linejoin": "round",
      }),
    );

const Cross = (h: H) =>
  h.svg
    .attrs({ width: "10", height: "10", viewBox: "0 0 10 10", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M2 2l6 6M8 2 2 8",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linecap": "round",
      }),
    );

/** A file's name, and what kind it is and how big, or what went wrong. */
const FileWords = (h: H, name: string, below: string, failed = false) =>
  h.span
    .class("file-words")
    .children(
      h.span.class("file-name").children(name),
      h.span.class("file-meta", failed && "unattached").children(below),
    );

/** A file in a message sent: a picture opens full size, anything else downloads. */
const SentFile = (h: H, file: Attachment) => {
  const href = `/files/${file.hash}`;
  const name = file.name ?? "Untitled";

  return pictures.has(file.mediaType)
    ? h.a
        .key(file.hash)
        .class("shot")
        .attrs({ href, target: "_blank", rel: "noopener", "aria-label": `Open ${name}` })
        .children(h.img.attrs({ src: href, alt: name, loading: "lazy" }))
    : h.a
        .key(file.hash)
        .class("file", "paper")
        .attrs({
          href: `${href}?name=${encodeURIComponent(name)}`,
          download: name,
          title: name,
          "aria-label": `Download ${name}`,
        })
        .children(
          h.span.class("file-mark").children(Page(h)),
          FileWords(h, name, `${kindOf(file.mediaType, file.name)} · ${sizeOf(file.size)}`),
        );
};

/** A file attached to the message being written: on its way up, up, or turned down. */
const AttachedFile = (h: H, file: Attached) => {
  const uploading = file.progress !== null;
  const failed = file.failure !== null;
  const shownAsPicture = file.preview !== null && !failed;

  return h.div
    .key(file.key)
    .class(
      "attached",
      shownAsPicture ? "picture" : "file",
      uploading && "uploading",
      failed && "unattached",
    )
    .attr("title", file.name)
    .children(
      shownAsPicture
        ? h.img.attrs({ src: file.preview ?? "", alt: file.name })
        : [
            h.span.class("file-mark").children(Page(h)),
            FileWords(
              h,
              file.name,
              file.failure ?? `${kindOf(file.mediaType, file.name)} · ${sizeOf(file.size)}`,
              failed,
            ),
          ],
      uploading &&
        h.span
          .class("progress")
          .attrs({ role: "progressbar", "aria-label": `Uploading ${file.name}` })
          .style({ "--progress": String(file.progress) }),
      h.button
        .class("remove")
        .attrs({ type: "button", "aria-label": `Remove ${file.name}` })
        .on("click", ConversationPageMessage.RemovedFile({ key: file.key }))
        .children(Cross(h)),
    );
};

/** The message box. It grows with what's written in it, up to a few lines. */
const Composer = (
  h: H,
  draft: string,
  attached: ReadonlyArray<Attached>,
  enterSends: boolean,
  notice: string | null,
  atLatest: boolean,
  // Lumkin is working and nothing is written, so the button stops it rather than sends.
  stops: boolean,
  offline: boolean,
) =>
  h.div.class("dock").children(
    Jump(h, !atLatest),
    notice !== null && h.p.class("notice").attr("role", "alert").children(notice),
    h.p
      .class("status")
      .attr("role", "status")
      .children(offline && "Reconnecting"),
    h.form
      .class("composer", "paper")
      .on("submit", ConversationPageMessage.RequestedSend())
      .children(
        attached.length > 0 &&
          h.div.class("attachments").children(attached.map((file) => AttachedFile(h, file))),
        h.label
          .class("button", "quiet", "attach")
          .attr("title", "Attach files")
          .children(
            Plus(h),
            h.input
              .class("hidden-input")
              .attrs({ type: "file", multiple: "", "aria-label": "Attach files" })
              .value("")
              .on("change", ({ files }) =>
                files.length > 0 ? ConversationPageMessage.PickedFiles({ files }) : undefined,
              ),
          ),
        // The hidden copy of the text sizes the box, since a textarea doesn't grow by itself.
        h.div
          .class("grows")
          .attr("data-text", `${draft} `)
          .children(
            h.textarea
              .attrs({
                rows: "1",
                placeholder: "Write to Lumkin",
                "aria-label": "Write to Lumkin",
                autocomplete: "off",
              })
              .value(draft)
              .onMount(
                PastedFiles().pipe(
                  Mount.map((files) => ConversationPageMessage.PickedFiles({ files })),
                ),
              )
              .on("input", ({ value }) => ConversationPageMessage.UpdatedDraft({ text: value }))
              .on(
                "keydown",
                ({ key, shift, composing }) =>
                  enterSends && key === "Enter" && !shift && !composing
                    ? ConversationPageMessage.RequestedSend()
                    : undefined,
                { preventDefault: true },
              ),
          ),
        // One button, in the same place: Send, or Stop while Lumkin works and nothing is written.
        h.button
          .class("button", "primary", "send", stops && "stops")
          .attrs({ type: stops ? "button" : "submit", "aria-label": stops ? "Stop" : "Send" })
          .disabled(!stops && !canSend(draft, attached))
          .on("click", () => (stops ? ConversationPageMessage.RequestedStop() : undefined))
          .children(Arrow(h, up), Square(h)),
      ),
  );

/** The one conversation with Lumkin, which never ends. */
export const ConversationPage = Html.component({
  name: "ConversationPage",
  props: Schema.Struct({
    // When and where the page was opened, for the greeting and for naming days.
    now: Schema.Number,
    timeZone: Schema.String,
    // Whether Enter sends, as with a keyboard. On a phone, Enter starts a new line.
    enterSends: Schema.Boolean,
  }),
  model: Schema.Struct({
    // The tool lines opened to show what each tool gave back.
    open: Schema.Array(Schema.String),
    draft: Schema.String,
    // What went wrong with the last message sent, until the next is sent.
    notice: Schema.NullOr(Schema.String),
    // How many messages this page has sent, which names the next.
    count: Schema.Int,
    // The messages sent from this page. The last gets room below it.
    sent: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        text: Schema.String,
        files: Schema.Array(FilePart),
        queueId: Schema.NullOr(Schema.Int),
        time: Schema.NullOr(Schema.Number),
      }),
    ),
    // The files attached to the message being written, in the order they were added.
    attached: Schema.Array(Attached),
    // How many files this page has had attached, which names the next.
    attachedCount: Schema.Int,
    // Files are being dragged over the page.
    dropping: Schema.Boolean,
    // Whether the latest is in view.
    atLatest: Schema.Boolean,
    // How long Lumkin has been thinking, on the line that says so.
    waited: Schema.NullOr(Schema.Struct({ key: Schema.String, seconds: Schema.Int })),
    // Asked Lumkin to stop, and not yet heard back.
    stopping: Schema.Boolean,
    // The provider picked for the model, once the owner has picked one.
    provider: Schema.NullOr(Provider),
    // Signing in to ChatGPT, for the model, if under way.
    signingIn: Schema.NullOr(
      Schema.Struct({
        url: Schema.NullOr(Schema.String),
        answer: Schema.String,
        finishing: Schema.Boolean,
        failed: Schema.Boolean,
      }),
    ),
    // Claude Code on the server, once Anthropic is picked.
    claude: Schema.NullOr(
      Schema.Struct({
        state: Schema.Literals([
          "checking",
          "downloading",
          "download-failed",
          "signed-out",
          "signing-in",
          "signed-in",
          "connecting",
          "unavailable",
          "no-sign-in",
        ]),
        plan: Schema.NullOr(Schema.String),
        download: Schema.optionalKey(
          Schema.Struct({ received: Schema.Number, total: Schema.Number }),
        ),
      }),
    ),
    // Giving an API key for the model, if under way.
    keying: Schema.NullOr(
      Schema.Struct({ key: Schema.String, connecting: Schema.Boolean, failed: Schema.Boolean }),
    ),
    // Just connected the model from this page: the card says so, the old words fade, and then the
    // card goes as the greeting arrives. Only on the page: it isn't kept anywhere.
    welcome: Schema.NullOr(Schema.Literals(["connected", "fading", "going"])),
    // Asked to connect the model again after a turn failed, though it's still connected.
    reconnecting: Schema.Boolean,
    searchKey: SearchKey,
    // Said Not now, and not yet heard back.
    declining: Schema.Boolean,
    // The ask last answered by connecting it here, said where it was. Only on the page.
    connected: Schema.NullOr(
      Schema.Struct({
        key: Schema.String,
        toolCallId: Schema.String,
        capability: Ask.fields.capability,
      }),
    ),
  }),
  message: ConversationPageMessage,
  queries: {
    thread: { query: ReadMain, args: () => ({}) },
  },
}).make({
  init: () => ({
    open: [],
    draft: "",
    notice: null,
    sent: [],
    count: 0,
    attached: [],
    attachedCount: 0,
    dropping: false,
    atLatest: true,
    waited: null,
    stopping: false,
    provider: null,
    signingIn: null,
    claude: null,
    keying: null,
    welcome: null,
    reconnecting: false,
    searchKey: { key: "", connecting: false, failure: null },
    declining: false,
    connected: null,
  }),
  update: {
    ClickedTool: ($, { key }) =>
      $.evolve({
        open: (open) => (open.includes(key) ? open.filter((each) => each !== key) : [...open, key]),
      }),
    UpdatedDraft: ($, { text }) => $.evolve({ draft: text }),
    RemovedFile: ($, { key }) =>
      $.evolve({ attached: (attached) => attached.filter((file) => file.key !== key) }).run(
        Command.interrupt(UploadFile, { key }),
      ),
    // Up to the most a message can have. Each starts uploading at once.
    PickedFiles: ($, { files }) => {
      const taken = files
        .slice(0, Math.max(filesPerMessage - $.model.attached.length, 0))
        .map((file, index) => ({ key: `file-${$.model.attachedCount + index + 1}`, file }));
      const fits = taken.filter(({ file }) => file.size <= maxUploadBytes);

      return $.evolve({
        dropping: false,
        attachedCount: (count) => count + taken.length,
        notice: (notice) =>
          taken.length < files.length
            ? `A message can have at most ${filesPerMessage} files.`
            : notice,
        attached: (attached) => [
          ...attached,
          ...taken.map(({ key, file }) => ({
            key,
            name: file.name,
            mediaType: file.type || "application/octet-stream",
            size: file.size,
            preview: null,
            progress: file.size <= maxUploadBytes ? 0 : null,
            hash: null,
            failure: file.size <= maxUploadBytes ? null : tooLarge,
          })),
        ],
      }).run(...fits.map(({ key, file }) => UploadFile.make({ key, file })));
    },
    DraggedFilesIn: ($) => $.evolve({ dropping: true }),
    DraggedFilesOut: ($) => $.evolve({ dropping: false }),
    ShowedPreview: ($, { key, url }) =>
      $.evolve({
        attached: (attached) =>
          attached.map((file) => (file.key === key ? { ...file, preview: url } : file)),
      }),
    UploadProgressed: ($, { key, progress }) =>
      $.evolve({
        attached: (attached) =>
          attached.map((file) => (file.key === key ? { ...file, progress } : file)),
      }),
    // A picture is shown from Lumkin from now on, as it will be once sent.
    Uploaded: ($, { key, hash }) =>
      $.evolve({
        attached: (attached) =>
          attached.map((file) =>
            file.key === key
              ? {
                  ...file,
                  hash,
                  progress: null,
                  preview: pictures.has(file.mediaType) ? `/files/${hash}` : null,
                }
              : file,
          ),
      }),
    FailedUpload: ($, { key, failure }) =>
      $.evolve({
        attached: (attached) =>
          attached.map((file) =>
            file.key === key ? { ...file, progress: null, failure, preview: null } : file,
          ),
      }),
    // Lumkin may be working on an earlier one. A message sent meanwhile waits its turn.
    RequestedSend: ($) => {
      const text = $.model.draft.trim();
      const key = `sent-${$.model.count + 1}`;
      const files = $.model.attached.flatMap(({ hash, name, mediaType, size }) =>
        hash === null ? [] : [{ type: "file" as const, hash, name, mediaType, size }],
      );

      // Shown at once, at the top, before the server has it.
      return !canSend($.model.draft, $.model.attached)
        ? $.model
        : $.evolve({
            draft: "",
            attached: [],
            notice: null,
            sent: (sent) => [...sent, { key, text, files, queueId: null, time: null }],
            count: (count) => count + 1,
          }).run(SendMessage.make({ key, text, files }));
    },
    SucceededSendMessage: ($, { key, queueId, time }) =>
      $.evolve({
        sent: (sent) => sent.map((each) => (each.key === key ? { ...each, queueId, time } : each)),
      }),
    // Taken off the page, and put back in the box, ahead of anything written since.
    FailedSendMessage: ($, { key, text }) => {
      const files = $.model.sent.find((each) => each.key === key)?.files ?? [];

      return $.evolve({
        sent: (sent) => sent.filter((each) => each.key !== key),
        draft: (draft) => (draft === "" ? text : `${text}\n\n${draft}`),
        attachedCount: (count) => count + files.length,
        attached: (attached) => [
          ...files.map((file, index) => ({
            key: `file-${$.model.attachedCount + index + 1}`,
            name: file.name ?? "Untitled",
            mediaType: file.mediaType,
            size: file.size,
            preview: pictures.has(file.mediaType) ? `/files/${file.hash}` : null,
            progress: null,
            hash: file.hash,
            failure: null,
          })),
          ...attached,
        ],
        notice: "That didn't send. Check your connection, and try again.",
      });
    },
    ScrolledConversation: ($, { atLatest }) => $.evolve({ atLatest }),
    Waited: ($, { key, seconds }) => $.evolve({ waited: { key, seconds } }),
    ClickedJumpToLatest: ($) =>
      $.run(
        HtmlCommand.scrollIntoView(latest, () => Component.noop, {
          block: "end",
          behavior: "smooth",
        }),
      ),
    // Once, however often it's pressed. The thread says when the turn has ended.
    RequestedStop: ($) =>
      $.model.stopping ? $.model : $.evolve({ stopping: true, notice: null }).run(StopTurn.make()),
    FinishedStop: ($, { stopped }) =>
      $.evolve({
        stopping: false,
        notice: stopped ? null : "That didn't stop Lumkin. Check your connection, and try again.",
      }),
    RequestedSignIn: ($) =>
      $.evolve({
        notice: null,
        signingIn: {
          url: null,
          answer: "",
          finishing: false,
          failed: false,
        },
      }).run(StartSignIn.make()),
    GotSignInLink: ($, { url }) =>
      $.evolve({ signingIn: (signingIn) => signingIn && { ...signingIn, url } }),
    UpdatedSignInAnswer: ($, { text }) =>
      $.evolve({
        signingIn: (signingIn) => signingIn && { ...signingIn, answer: text, failed: false },
      }),
    RequestedFinishSignIn: ($) => {
      const signingIn = $.model.signingIn;

      return signingIn === null ||
        signingIn.url === null ||
        signingIn.finishing ||
        signingIn.answer.trim() === ""
        ? $.model
        : $.evolve({ signingIn: { ...signingIn, finishing: true } }).run(
            FinishSignIn.make({ address: signingIn.answer }),
          );
    },
    // Each link works once, so a new one is needed.
    FailedSignIn: ($) =>
      $.evolve({
        signingIn: (signingIn) =>
          signingIn && { ...signingIn, url: null, answer: "", finishing: false, failed: true },
      }).run(StartSignIn.make()),
    FailedSignInLink: ($) =>
      $.evolve({
        signingIn: null,
        notice: "That didn't start signing in. Check your connection, and try again.",
      }),
    // The card stays, to say so, while the thread hears the same.
    SignedIn: ($) => $.evolve({ welcome: "connected" }).run(WaitToWelcome.make({ ms: 900 })),
    RequestedCancelSignIn: ($) => $.evolve({ signingIn: null }),
    PickedProvider: ($, { provider }) =>
      provider === "anthropic"
        ? $.evolve({ provider, claude: { state: "checking", plan: null } }).run(CheckClaude.make())
        : $.evolve({ provider }),
    RequestedProviders: ($) =>
      $.evolve({ provider: null, signingIn: null, claude: null, keying: null }),
    RequestedKey: ($) => $.evolve({ keying: { key: "", connecting: false, failed: false } }),
    UpdatedKey: ($, { text }) =>
      $.evolve({ keying: (keying) => keying && { ...keying, key: text, failed: false } }),
    RequestedConnectKey: ($) => {
      const keying = $.model.keying;

      const provider = $.model.provider;

      return provider === null || keying === null || keying.connecting || keying.key.trim() === ""
        ? $
        : $.evolve({ keying: { ...keying, connecting: true } }).run(
            ConnectKey.make({ provider, key: keying.key }),
          );
    },
    ConnectedKey: ($) => $.evolve({ welcome: "connected" }).run(WaitToWelcome.make({ ms: 900 })),
    FailedKey: ($) =>
      $.evolve({ keying: (keying) => keying && { ...keying, connecting: false, failed: true } }),
    RequestedCancelKey: ($) => $.evolve({ keying: null }),
    RequestedCheckClaude: ($) =>
      $.evolve({ claude: { state: "checking", plan: null } }).run(CheckClaude.make()),
    // Not if the owner went back meanwhile.
    CheckedClaude: ($, { signedIn, plan }) =>
      $.evolve({
        claude: (claude) => claude && { state: signedIn ? "signed-in" : "signed-out", plan },
      }),
    RequestedClaudeSignIn: ($) =>
      $.evolve({ claude: (claude) => claude && { ...claude, state: "signing-in" } }),
    // Over, however it ended: Claude Code says whether it's signed in now.
    ClosedClaudeSignIn: ($, { code }) =>
      code === 4000
        ? $.evolve({ claude: (claude) => claude && { ...claude, state: "no-sign-in" } })
        : $.evolve({ claude: { state: "checking", plan: null } }).run(CheckClaude.make()),
    RequestedUseClaude: ($) =>
      $.evolve({ claude: (claude) => claude && { ...claude, state: "connecting" } }).run(
        UseClaude.make(),
      ),
    UsedClaude: ($) => $.evolve({ welcome: "connected" }).run(WaitToWelcome.make({ ms: 900 })),
    FailedUseClaude: ($) =>
      $.evolve({
        claude: (claude) => claude && { ...claude, state: "signed-in" },
        notice: "That didn't connect. Check your connection, and try again.",
      }),
    RequestedCancelClaudeSignIn: ($) =>
      $.evolve({ claude: { state: "checking", plan: null } }).run(CheckClaude.make()),
    FailedCheckClaude: ($) =>
      $.evolve({ claude: (claude) => claude && { state: "unavailable", plan: null } }),
    // Asked again in a moment, while the owner is still on the step.
    DownloadingClaude: ($, { received, total }) =>
      $.model.claude === null
        ? $.model
        : $.evolve({
            claude: {
              state: "downloading",
              plan: null,
              ...(total === null ? {} : { download: { received, total } }),
            },
          }).run(WaitForClaudeDownload.make()),
    WaitedForClaudeDownload: ($) =>
      $.model.claude?.state === "downloading" ? $.run(CheckClaude.make()) : $.model,
    FailedClaudeDownload: ($) =>
      $.evolve({ claude: (claude) => claude && { state: "download-failed", plan: null } }),
    RequestedRetryClaudeDownload: ($) =>
      $.evolve({ claude: { state: "downloading", plan: null } }).run(RetryClaudeDownload.make()),
    // The old words fade first, so they never change under the eye.
    WaitedToWelcome: ($) =>
      $.model.welcome === "connected"
        ? $.evolve({ welcome: "fading" }).run(WaitToWelcome.make({ ms: 220 }))
        : $.evolve({ welcome: "going" }),
    Welcomed: ($) =>
      $.evolve({
        welcome: null,
        provider: null,
        signingIn: null,
        claude: null,
        keying: null,
        reconnecting: false,
      }),
    // Claude Code's own sign-in, or the choice of provider, in the card below.
    RequestedReconnect: ($, { claude }) =>
      claude
        ? $.evolve({
            reconnecting: true,
            provider: "anthropic",
            signingIn: null,
            keying: null,
            claude: { state: "checking", plan: null },
          }).run(CheckClaude.make())
        : $.evolve({
            reconnecting: true,
            provider: null,
            signingIn: null,
            claude: null,
            keying: null,
          }),
    UpdatedSearchKey: ($, { text }) =>
      $.evolve({ searchKey: (searchKey) => ({ ...searchKey, key: text, failure: null }) }),
    RequestedConnectSearch: ($, { key, toolCallId }) => {
      const searchKey = $.model.searchKey;

      return searchKey.connecting || searchKey.key.trim() === ""
        ? $.model
        : $.evolve({
            searchKey: { ...searchKey, connecting: true, failure: null },
            connected: { key, toolCallId, capability: "search" },
          }).run(ConnectSearch.make({ key: searchKey.key }));
    },
    ConnectedSearch: ($) => $.evolve({ searchKey: { key: "", connecting: false, failure: null } }),
    FailedSearchKey: ($, { failure }) =>
      $.evolve({
        searchKey: (searchKey) => ({ ...searchKey, connecting: false, failure }),
        connected: null,
      }),
    RequestedDecline: ($, { toolCallIds }) =>
      $.model.declining
        ? $.model
        : $.evolve({
            declining: true,
            searchKey: (searchKey) => ({ ...searchKey, failure: null }),
          }).run(DeclineAsks.make({ toolCallIds })),
    // A failure is said in the card, where Not now was pressed.
    FinishedDecline: ($, { declined }) =>
      $.evolve({
        declining: false,
        searchKey: (searchKey) => ({ ...searchKey, failure: declined ? null : "failed" }),
      }),
  },
  view: (
    h,
    {
      open,
      draft,
      notice,
      sent,
      attached,
      dropping,
      atLatest,
      waited,
      provider,
      signingIn,
      claude,
      keying,
      welcome,
      reconnecting,
      searchKey,
      declining,
      connected,
    },
  ) => {
    const thread = h.queries.thread;
    const loaded = AsyncResult.isSuccess(thread);
    const projected = loaded
      ? project(thread.value.events, thread.value.waiting, h.props.timeZone, thread.value.asks)
      : { items: [], working: false };
    const shown = withConnected(projected.items, connected);
    const items = withSent(shown, sent, h.props.now, h.props.timeZone);
    // A message on its way to Lumkin counts as work.
    const working = projected.working || items.length > shown.length;
    const clock = h.props;
    const offline = loaded && !thread.value.connected;
    const groups = exchanges(items);
    const last = groups.at(-1);
    const mine = sent.at(-1)?.key;
    const room =
      last !== undefined && last.items.some((item) => item.key === mine) ? last.key : null;
    const scroller = h.main.class("scroller");
    const needsModel = loaded && !thread.value.connections.model.connected;
    const card = ModelAsk(h, provider, signingIn, keying, claude, welcome !== null);
    const modelCard =
      welcome !== null
        ? card.onMount(
            CardLeaves({ going: welcome === "going" }).pipe(
              Mount.map(() => ConversationPageMessage.Welcomed()),
            ),
          )
        : (needsModel || reconnecting) && card;
    // It says who it is once, before it can do anything. After that, it greets.
    const introduces = welcome === null ? needsModel : welcome !== "going";

    return h.div
      .class(
        "conversation",
        working && "working",
        offline && "offline",
        loaded && items.length === 0 && "empty",
      )
      .dropTarget({ accepts: ["Files"], dropEffect: "copy" })
      .on("dragenter", ConversationPageMessage.DraggedFilesIn())
      .on("dragleave", ConversationPageMessage.DraggedFilesOut())
      .on("drop", ({ files }) => ConversationPageMessage.PickedFiles({ files }))
      .children(
        (loaded
          ? scroller.onMount(
              FollowLatest({ room }).pipe(
                Mount.map((atLatest) => ConversationPageMessage.ScrolledConversation({ atLatest })),
              ),
            )
          : scroller
        ).children(
          h.div
            .class("column")
            .ref(latest)
            .children(
              loaded &&
                items.length === 0 &&
                h.div
                  .class(
                    "hello",
                    welcome === "fading" && "leaves",
                    welcome === "going" && "arrives",
                  )
                  .children(
                    Flame(h),
                    h.h1(introduces ? "Hi, I'm Lumkin." : greeting(clock)),
                    h.p(
                      introduces
                        ? "Connect a provider below, and we can get started."
                        : "Tell me what's on your plate, or ask me anything.",
                    ),
                  ),
              groups.length === 0 && modelCard,
              // The card goes in the last exchange, so it shows in the room below a message sent here.
              groups.map((group) =>
                h.div
                  .key(group.key)
                  .class("exchange", group.key === room && "room")
                  .children(
                    group.items.map((item) =>
                      item.kind === "ask"
                        ? SearchAsk(h, item, searchKey, declining)
                        : item.kind === "pending"
                          ? Thinking(h, item.key, waited)
                          : Line(h, item, clock, open),
                    ),
                    group === last && modelCard,
                  ),
              ),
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
          offline,
        ),
        dropping && h.div.class("drop").children(h.p("Drop files to attach them")),
      );
  },
});
