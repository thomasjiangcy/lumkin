import { Command, Component, Mount, Query, UiSchema } from "@effect/ui";
import { Drawer, Select } from "@effect/ui-kit";
import { Html, HtmlCommand, Markdown, MarkdownParser } from "@effect/ui/html";
import { DateTime, Effect, Queue, Redacted, Schedule, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import { Ask, LumkinApi, Waiting } from "@lumkin/api";
import { PlainEvent } from "@lumkin/api/events.ts";

import { dayOf, exchanges, project, withSent, type Item, type ToolWords } from "./conversation.ts";
import { logos } from "./logos.ts";

const Thread = Schema.Struct({
  events: Schema.Array(PlainEvent),
  waiting: Schema.Array(Waiting),
  asks: Schema.Array(Ask),
  // False while the page can't reach Lumkin. It still has what it read before.
  connected: Schema.Boolean,
});

/**
 * The main thread, kept up to date: its events, the messages still waiting, and what Lumkin asks
 * the owner for. It reads them each time `/updates` says to, taking only the events after the last
 * it has. Asks are read with the thread, since a failed turn can mean a sign-in has lapsed.
 */
export class ReadMain extends Query.StreamService<ReadMain>()("conversation/ReadMain", {
  success: Thread,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        Stream.suspend(() => {
          let thread: typeof Thread.Type = { events: [], waiting: [], asks: [], connected: false };
          let read = false;

          const readNew = Effect.suspend(() =>
            Effect.all([
              lumkin.threads.read({
                params: { id: "main" },
                query: { after: thread.events.at(-1)?.id ?? 0 },
              }),
              lumkin.connections.asks(),
            ]),
          ).pipe(
            Effect.map(([{ events, waiting }, { asks }]) => {
              read = true;
              thread = { events: [...thread.events, ...events], waiting, asks, connected: true };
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

export const ConversationPageMessage = UiSchema.TaggedEnum({
  ClickedTool: { key: Schema.String },
  UpdatedDraft: { text: Schema.String },
  RequestedSend: {},
  SucceededSendMessage: { key: Schema.String, queueId: Schema.Int, time: Schema.Number },
  FailedSendMessage: { key: Schema.String, text: Schema.String },
  ScrolledConversation: { atLatest: Schema.Boolean },
  ClickedJumpToLatest: {},
  RequestedStop: {},
  FinishedStop: { stopped: Schema.Boolean },
  UpdatedKey: { ask: Schema.Int, text: Schema.String },
  RequestedGiveKey: { ask: Schema.Int },
  RequestedNotNow: { ask: Schema.Int },
  RequestedOpenChoice: { ask: Schema.Int },
  RequestedCloseChoice: {},
  PickedChoice: { ask: Schema.Int, value: Schema.String },
  RequestedSignIn: { ask: Schema.Int },
  GotSignInLink: { url: Schema.String },
  UpdatedSignInAnswer: { text: Schema.String },
  RequestedFinishSignIn: {},
  FailedSignIn: {},
  FailedSignInLink: {},
  SignedIn: {},
  RequestedCancelSignIn: {},
});

/** Sends what the owner wrote to the main thread, where it waits for a worker to take it in. */
export class SendMessage extends Command.Service<SendMessage>()("conversation/SendMessage", {
  // The key it's shown under on the page, and what it says.
  args: { key: Schema.String, text: Schema.String },
  success: ConversationPageMessage,
  // One at a time, so messages arrive in the order they were sent.
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ key: shown, text }) => {
        // The same key on each try, so a message whose answer was lost isn't added twice.
        const key = crypto.randomUUID();

        return lumkin.threads
          .send({
            params: { id: "main" },
            headers: { "idempotency-key": key },
            payload: { content: [{ type: "text", text }] },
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

// How close to the end still counts as at the latest, in pixels.
const near = 24;
const ease = "cubic-bezier(0.22, 0.9, 0.3, 1)";

/**
 * Keeps the conversation at the latest. It opens there, and follows what arrives while it's
 * there. A message sent here glides to the top as soon as it's sent, with room below for what
 * comes of it, and stays put while that arrives. Whatever arrives rises in. It reports whether
 * the latest is in view, for the button that jumps there.
 */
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

const Line = (h: H, item: Item, clock: Clock, open: ReadonlyArray<string>) => {
  switch (item.kind) {
    case "day":
      return h.div.key(item.key).class("day").children(dayLabel(item.day, clock));
    case "you":
      return h.div
        .key(item.key)
        .class("you", "paper")
        .children(item.time !== null && h.time.children(timeOf(item.time, clock)), item.text);
    case "said":
      return h.div.key(item.key).class("said").children(Said(h, item.text));
    case "tool": {
      const done = item.state === "done";
      const stopped = item.state === "stopped";
      const isOpen = done && open.includes(item.key);

      return h.div
        .key(item.key)
        .class("tool", done ? "done" : !stopped && "running", isOpen && "open")
        .children(
          h.button
            .class("tool-head")
            .attrs({ type: "button", "aria-expanded": String(isOpen) })
            .disabled(!done)
            .on("click", ConversationPageMessage.ClickedTool({ key: item.key }))
            .children(
              h.span
                .class("label")
                .children(
                  Words(h, item.words, done),
                  item.failed && h.span.class("flag").children(" · failed"),
                  stopped && h.span.class("aside").children(" · stopped"),
                ),
              Chevron(h),
            ),
          isOpen && h.pre.class("tool-output").children(item.output),
        );
    }
    case "pending":
      return h.div
        .key(item.key)
        .class("pending")
        .children(h.span.class("light").attrs({ role: "img", "aria-label": "Lumkin is working" }));
    case "failed":
      return h.p
        .key(item.key)
        .class("failed")
        .children("Lumkin couldn't finish this. ", h.span("Send a message to try again."));
    case "stopped":
      return h.p.key(item.key).class("stopped").children("Stopped.");
  }
};

type AskOf = typeof Ask.Type;

/** Who can give Lumkin each thing it asks for, first the one picked unless the owner picks another. */
const providers = {
  // Claude joins once Lumkin can sign in to it.
  model: [{ value: "chatgpt", label: "ChatGPT", logo: "openai" }],
  search: [
    { value: "openrouter", label: "OpenRouter", logo: "openrouter" },
    { value: "vercel", label: "Vercel AI Gateway", logo: "vercel" },
  ],
} as const satisfies Record<
  AskOf["connection"],
  ReadonlyArray<{ value: string; label: string; logo: keyof typeof logos }>
>;

type Provider = (typeof providers)[AskOf["connection"]][number];

/**
 * How signing in with each plan goes. Lumkin may run on another machine, where the plan's sign-in
 * can't hand back to it by itself, so the owner brings back what it ends on.
 */
const signInWords = {
  chatgpt: {
    open: "Sign in to ChatGPT",
    answer: "You'll end up on a page that won't load. Copy its address, and paste it here.",
    placeholder: "http://127.0.0.1:1455/auth/callback?…",
  },
  claude: {
    open: "Sign in to Claude",
    answer: "Claude shows a code once you've signed in. Copy it, and paste it here.",
    placeholder: "Paste the code",
  },
} as const satisfies Record<SigningIn["provider"], unknown>;

/** A sign-in under way: the plan, the link once the server has made it, and what's pasted back. */
interface SigningIn {
  readonly ask: number;
  readonly provider: "chatgpt" | "claude";
  readonly url: string | null;
  readonly answer: string;
  readonly finishing: boolean;
  readonly failed: boolean;
}

/** What the owner is asked for each key, in plain words. */
const keyWords = {
  search: "Give Lumkin a key to search the web",
} as const;

const Logo = (h: H, logo: keyof typeof logos) =>
  h.svg
    .class("logo")
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(
      logos[logo].map((d) => h.path.attrs({ d, fill: "currentColor", "fill-rule": "evenodd" })),
    );

const Check = (h: H) =>
  h.svg
    .class("check")
    .attrs({ viewBox: "0 0 12 12", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M2.5 6.5 5 9l4.5-6",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

const ChoiceFace = (h: H, picked: Provider) => [
  Logo(h, picked.logo),
  h.span.class("choice-name").children(picked.label),
  h.span.class("choice-icon").children(Chevron(h)),
];

/** On a touch screen: a sheet from the bottom, which a swipe down puts away. */
const ChoiceSheet = (
  h: H,
  ask: number,
  title: string,
  options: ReadonlyArray<Provider>,
  picked: Provider,
  open: boolean,
  disabled: boolean,
) =>
  Drawer(h, {
    key: `choice-${ask}`,
    props: { open, modal: true, swipeDirection: "down" },
    onEmit: {
      RequestedOpen: () => ConversationPageMessage.RequestedOpenChoice({ ask }),
      RequestedClose: () => ConversationPageMessage.RequestedCloseChoice(),
      Settled: () => undefined,
      Snapped: () => undefined,
    },
    view: (drawer) =>
      h.div.class("chooser").children(
        drawer
          .trigger(h.button)
          .class("button", "choice")
          .disabled(disabled)
          .children(ChoiceFace(h, picked)),
        drawer
          .portal(h.dialog)
          ?.class("sheet-portal")
          .children(
            drawer.backdrop(h.div)?.class("sheet-backdrop"),
            drawer
              .viewport(h.div)
              .class("sheet-viewport")
              .children(
                drawer
                  .popup(h.div)
                  .class("sheet")
                  .children(
                    h.div.class("sheet-handle").attr("aria-hidden", "true"),
                    drawer.title(h.h2).class("sheet-title").children(title),
                    options.map((option) =>
                      h.button
                        .key(option.value)
                        .class("sheet-option")
                        .attrs({
                          type: "button",
                          "aria-pressed": String(option.value === picked.value),
                        })
                        .on(
                          "click",
                          ConversationPageMessage.PickedChoice({ ask, value: option.value }),
                        )
                        .children(
                          Logo(h, option.logo),
                          h.span.class("choice-name").children(option.label),
                          option.value === picked.value && Check(h),
                        ),
                    ),
                  ),
              ),
          ),
      ),
  });

/** With a mouse or a keyboard: a list that opens under the button. */
const ChoiceList = (
  h: H,
  ask: number,
  options: ReadonlyArray<Provider>,
  picked: Provider,
  open: boolean,
  disabled: boolean,
) =>
  Select(h, {
    props: {
      open,
      value: picked.value,
      items: options.map(({ value, label }) => ({ value, label })),
      alignItemWithTrigger: false,
      sideOffset: 6,
      disabled,
    },
    onEmit: {
      RequestedOpen: () => ConversationPageMessage.RequestedOpenChoice({ ask }),
      RequestedClose: () => ConversationPageMessage.RequestedCloseChoice(),
      Picked: ({ value }) => ConversationPageMessage.PickedChoice({ ask, value: String(value) }),
      Settled: () => undefined,
    },
    view: (select) =>
      h.div.class("chooser").children(
        select
          .trigger(h.button)
          .class("button", "choice")
          .children(
            Logo(h, picked.logo),
            select.value(h.span).class("choice-name"),
            select.icon(h.span).class("choice-icon").children(Chevron(h)),
          ),
        select
          .positioner(h.div)
          .class("choice-positioner")
          .children(
            select
              .popup(h.div)
              .class("choice-popup")
              .children(
                options.map((option) =>
                  select
                    .item({ element: h.div, value: option.value })
                    .class("choice-item")
                    .children(
                      Logo(h, option.logo),
                      select.itemText(h.div).class("choice-name").children(option.label),
                      select
                        .itemIndicator({ element: h.span, value: option.value })
                        ?.class("choice-check")
                        .children(Check(h)),
                    ),
                ),
              ),
          ),
      ),
  });

/** Picks who gives Lumkin what it asked for, each shown with its mark. */
const Chooser = (
  h: H,
  touch: boolean,
  ask: number,
  title: string,
  options: ReadonlyArray<Provider>,
  picked: Provider,
  open: boolean,
  disabled: boolean,
) =>
  // With nothing else to pick, it only says who.
  options.length === 1
    ? h.div
        .class("chooser")
        .children(
          h.div
            .class("choice", "only")
            .children(Logo(h, picked.logo), h.span.class("choice-name").children(picked.label)),
        )
    : touch
      ? ChoiceSheet(h, ask, title, options, picked, open, disabled)
      : ChoiceList(h, ask, options, picked, open, disabled);

interface Choosing {
  readonly choices: Readonly<Record<string, string>>;
  readonly choosing: number | null;
  readonly touch: boolean;
}

const pickedFor = (ask: AskOf, { choices }: Choosing): Provider => {
  const options: ReadonlyArray<Provider> = providers[ask.connection];

  return options.find(({ value }) => value === choices[ask.id]) ?? options[0]!;
};

/**
 * Asks for a model to think with. Nothing else can happen without one, so it can't be put off.
 * Once signing in, the plan stays shown and can still be changed, with the steps under it.
 */
const ModelAsk = (h: H, ask: AskOf, choosing: Choosing, signingIn: SigningIn | null) => {
  const title = `ask-${ask.id}-title`;
  const steps = signingIn?.ask === ask.id ? signingIn : null;
  const chooser = Chooser(
    h,
    choosing.touch,
    ask.id,
    "Sign in with",
    providers.model,
    pickedFor(ask, choosing),
    choosing.choosing === ask.id,
    steps?.finishing ?? false,
  );

  return h.form
    .key(`ask-${ask.id}`)
    .class("ask", "paper", steps?.failed && "rejected")
    .attrs({ "aria-labelledby": title })
    .on(
      "submit",
      steps === null
        ? ConversationPageMessage.RequestedSignIn({ ask: ask.id })
        : ConversationPageMessage.RequestedFinishSignIn(),
    )
    .children(
      h.p.class("ask-title").attr("id", title).children("Sign in with a plan you already have"),
      steps === null
        ? h.div
            .class("ask-row")
            .children(
              chooser,
              h.button.class("button", "primary").attr("type", "submit").children("Sign in"),
            )
        : [h.div.class("ask-row").children(chooser), ...SignInSteps(h, steps)],
    );
};

/** The plan's page opens in a new tab, and what it ends on comes back here. */
const SignInSteps = (h: H, signingIn: SigningIn) => {
  const words = signInWords[signingIn.provider];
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
    h.div.class("ask-actions").children(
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

/** Asks for a key a tool needs. What's typed goes to the server, never to the model. */
const KeyAsk = (
  h: H,
  ask: AskOf & { readonly connection: keyof typeof keyWords },
  key: string,
  giving: boolean,
  choosing: Choosing,
) => {
  const title = `ask-${ask.id}-title`;
  const picked = pickedFor(ask, choosing);
  const placeholder = `Paste your ${picked.label} key`;

  return h.form
    .key(`ask-${ask.id}`)
    .class("ask", "paper", ask.rejected && "rejected")
    .attrs({ "aria-labelledby": title })
    .on("submit", ConversationPageMessage.RequestedGiveKey({ ask: ask.id }))
    .children(
      h.p.class("ask-title").attr("id", title).children(keyWords[ask.connection]),
      ask.rejected &&
        h.p
          .class("ask-flag")
          .attr("role", "alert")
          .children("The key you gave didn't work. Try another."),
      Chooser(
        h,
        choosing.touch,
        ask.id,
        "Get the key from",
        providers[ask.connection],
        picked,
        choosing.choosing === ask.id,
        giving,
      ),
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
        .disabled(giving)
        .on("input", ({ value }) =>
          ConversationPageMessage.UpdatedKey({ ask: ask.id, text: value }),
        ),
      h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
      h.div.class("ask-actions").children(
        h.button
          .class("button", "quiet")
          .attr("type", "button")
          .disabled(giving)
          .on("click", ConversationPageMessage.RequestedNotNow({ ask: ask.id }))
          .children("Not now"),
        h.button
          .class("button", "primary")
          .attr("type", "submit")
          .disabled(giving || key.trim() === "")
          .children(giving ? "Giving…" : "Give key"),
      ),
    );
};

const AskCard = (
  h: H,
  ask: AskOf,
  keys: Readonly<Record<string, string>>,
  giving: number | null,
  choosing: Choosing,
  signingIn: SigningIn | null,
) =>
  ask.connection === "model"
    ? ModelAsk(h, ask, choosing, signingIn)
    : KeyAsk(
        h,
        { ...ask, connection: ask.connection },
        keys[ask.id] ?? "",
        giving === ask.id,
        choosing,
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

/** The message box. It grows with what's written in it, up to a few lines. */
const Composer = (
  h: H,
  draft: string,
  enterSends: boolean,
  notice: string | null,
  atLatest: boolean,
  // Lumkin is working and nothing is written, so the button stops it rather than sends.
  stops: boolean,
) =>
  h.div.class("dock").children(
    Jump(h, !atLatest),
    notice !== null && h.p.class("notice").attr("role", "alert").children(notice),
    h.form
      .class("composer", "paper")
      .on("submit", ConversationPageMessage.RequestedSend())
      .children(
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
          .disabled(!stops && draft.trim() === "")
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
    // A touch screen, as on a phone: Enter starts a new line rather than sending, since its
    // keyboard has no other key for one, and lists open as sheets from the bottom.
    touch: Schema.Boolean,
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
        queueId: Schema.NullOr(Schema.Int),
        time: Schema.NullOr(Schema.Number),
      }),
    ),
    // Whether the latest is in view.
    atLatest: Schema.Boolean,
    // Asked Lumkin to stop, and not yet heard back.
    stopping: Schema.Boolean,
    // What's typed in each ask for a key, by the ask's id.
    keys: Schema.Record(Schema.String, Schema.String),
    // The ask whose key is on its way to the server.
    giving: Schema.NullOr(Schema.Int),
    // Who the owner picked to give what each ask is for, by the ask's id, and whose list is open.
    choices: Schema.Record(Schema.String, Schema.String),
    choosing: Schema.NullOr(Schema.Int),
    // Signing in with a plan, for the model ask, if under way.
    signingIn: Schema.NullOr(
      Schema.Struct({
        ask: Schema.Int,
        provider: Schema.Literals(["chatgpt", "claude"]),
        url: Schema.NullOr(Schema.String),
        answer: Schema.String,
        finishing: Schema.Boolean,
        failed: Schema.Boolean,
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
    atLatest: true,
    stopping: false,
    keys: {},
    giving: null,
    choices: {},
    choosing: null,
    signingIn: null,
  }),
  update: {
    ClickedTool: ($, { key }) =>
      $.evolve({
        open: (open) => (open.includes(key) ? open.filter((each) => each !== key) : [...open, key]),
      }),
    UpdatedDraft: ($, { text }) => $.evolve({ draft: text }),
    // Lumkin may be working on an earlier one. A message sent meanwhile waits its turn.
    RequestedSend: ($) => {
      const text = $.model.draft.trim();

      const key = `sent-${$.model.count + 1}`;

      // Shown at once, at the top, before the server has it.
      return text === ""
        ? $.model
        : $.evolve({
            draft: "",
            notice: null,
            sent: (sent) => [...sent, { key, text, queueId: null, time: null }],
            count: (count) => count + 1,
          }).run(SendMessage.make({ key, text }));
    },
    SucceededSendMessage: ($, { key, queueId, time }) =>
      $.evolve({
        sent: (sent) => sent.map((each) => (each.key === key ? { ...each, queueId, time } : each)),
      }),
    // Taken off the page, and put back in the box, ahead of anything written since.
    FailedSendMessage: ($, { key, text }) =>
      $.evolve({
        sent: (sent) => sent.filter((each) => each.key !== key),
        draft: (draft) => (draft === "" ? text : `${text}\n\n${draft}`),
        notice: "That didn't send. Check your connection, and try again.",
      }),
    ScrolledConversation: ($, { atLatest }) => $.evolve({ atLatest }),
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
    UpdatedKey: ($, { ask, text }) => $.evolve({ keys: (keys) => ({ ...keys, [ask]: text }) }),
    // Sent with a command once the server keeps asks.
    RequestedGiveKey: ($, { ask }) =>
      ($.model.keys[ask] ?? "").trim() === "" || $.model.giving !== null
        ? $.model
        : $.evolve({ giving: ask }),
    RequestedNotNow: ($) => $.model,
    RequestedOpenChoice: ($, { ask }) => $.evolve({ choosing: ask }),
    RequestedCloseChoice: ($) => $.evolve({ choosing: null }),
    // Picking another plan while signing in starts again with that one.
    PickedChoice: ($, { ask, value }) =>
      $.evolve({
        choices: (choices) => ({ ...choices, [ask]: value }),
        choosing: null,
        signingIn: (signingIn) =>
          signingIn?.ask === ask && signingIn.provider !== value
            ? {
                ...signingIn,
                provider: value === "claude" ? "claude" : "chatgpt",
                url: null,
                answer: "",
                failed: false,
              }
            : signingIn,
      }),
    RequestedSignIn: ($, { ask }) =>
      $.evolve({
        notice: null,
        signingIn: {
          ask,
          provider: $.model.choices[ask] === "claude" ? "claude" : "chatgpt",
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
    // The card goes once the thread says nothing more is asked.
    SignedIn: ($) => $.evolve({ signingIn: null }),
    RequestedCancelSignIn: ($) => $.evolve({ signingIn: null }),
  },
  view: (
    h,
    { open, draft, notice, sent, atLatest, keys, giving, choices, choosing, signingIn },
  ) => {
    const thread = h.queries.thread;
    const loaded = AsyncResult.isSuccess(thread);
    const projected = loaded
      ? project(thread.value.events, thread.value.waiting, h.props.timeZone)
      : { items: [], working: false };
    const items = withSent(projected.items, sent, h.props.now, h.props.timeZone);
    // A message on its way to Lumkin counts as work.
    const working = projected.working || items.length > projected.items.length;
    const clock = h.props;
    const offline = loaded && !thread.value.connected;
    const groups = exchanges(items);
    const last = groups.at(-1);
    const mine = sent.at(-1)?.key;
    const room =
      last !== undefined && last.items.some((item) => item.key === mine) ? last.key : null;
    const scroller = h.main.class("scroller");
    const asks = loaded
      ? thread.value.asks.map((ask) =>
          AskCard(h, ask, keys, giving, { choices, choosing, touch: h.props.touch }, signingIn),
        )
      : [];
    const needsModel = loaded && thread.value.asks.some((ask) => ask.connection === "model");

    return h.div
      .class(
        "conversation",
        working && "working",
        offline && "offline",
        loaded && items.length === 0 && "empty",
      )
      .children(
        h.header.class("top").children(
          h.span
            .class("mark")
            .children(h.span.class("light").attr("aria-hidden", "true"), "lumkin"),
          h.span
            .class("status")
            .attr("role", "status")
            .children(offline && "Reconnecting"),
        ),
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
                  .class("hello")
                  .children(
                    h.h1(greeting(clock)),
                    h.p(
                      needsModel
                        ? "I'm Lumkin. First, I need a model to think with."
                        : "I'm Lumkin. Tell me what's on your plate, or ask me anything.",
                    ),
                  ),
              groups.length === 0 && asks,
              // Asks go in the last exchange, so they show in the room below a message sent here.
              groups.map((group) =>
                h.div
                  .key(group.key)
                  .class("exchange", group.key === room && "room")
                  .children(
                    group.items.map((item) => Line(h, item, clock, open)),
                    group === last && asks,
                  ),
              ),
            ),
        ),
        Composer(h, draft, !h.props.touch, notice, atLatest, working && draft.trim() === ""),
      );
  },
});
