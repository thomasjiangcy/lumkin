import { expect, it } from "@effect/vitest";

import type { Ask, Disconnecting } from "@lumkin/api";
import type { FileStoreStatus } from "@lumkin/api/connections/file-store.ts";
import type { LocalTranscriptionStatus } from "@lumkin/api/connections/local-transcription.ts";
import { en } from "@lumkin/words/en.ts";
import { zhHans } from "@lumkin/words/zh-hans.ts";
import type { Provider } from "#model/providers.ts";
import { pressedOnAsk } from "#external/buttons.ts";
import type { Card } from "#external/card.ts";
import * as Cards from "#external/cards.ts";
import { drawn, drawnWithoutLinks } from "./drawn.ts";

type Asked = Cards.Asked;

const draw = (card: Card, chat: number, linked: "button" | "text" = "button") =>
  (linked === "button" ? drawn : drawnWithoutLinks)(chat, card);

const origin = "https://lumkin.example";
const asked = (ask: Asked["ask"], files: Asked["files"] = null): Asked => ({ ask, files });
const message = "Dinner is in Ana's <shared> calendar. Let me in?";
const toConnect = (kind: "google" | "search") =>
  asked({ id: "4", toolCallId: "call", kind, message });
const toSwitch = asked({
  id: "5",
  toolCallId: "call",
  kind: "switch-model",
  to: { provider: "claude_plan", name: null },
});
const google = draw(Cards.cardFor(en, toConnect("google"), origin), 42);
const switching = draw(Cards.cardFor(en, toSwitch, origin), 42);

const after = (answer: "accepted" | "declined" | "closed", ask: Asked) =>
  draw(
    Cards.closedCard(en, {
      payload: Cards.payloadFor(en, ask, Cards.cardFor(en, ask, origin)),
      accepted: answer === "accepted",
      closed: answer === "closed",
    }),
    42,
  ).text;

it("asks in Lumkin's own words, with Not now, and a link to the ask's page or a Switch button", () => {
  expect(google).toEqual({
    chat_id: 42,
    text: "Dinner is in Ana's &lt;shared&gt; calendar. Let me in?",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:4" },
          { text: "Set it up", url: "https://lumkin.example/asks/4" },
        ],
      ],
    },
  });
  expect(switching).toEqual({
    chat_id: 42,
    text: "Switch to your Claude plan? It applies from your next message, in every thread.",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:5" },
          { text: "Switch", callback_data: "switch:5" },
        ],
      ],
    },
  });
});

it("sends the owner to Lumkin's page to add a machine, with no code in the chat", () => {
  expect(
    draw(Cards.cardFor(en, { ask: { id: "8", toolCallId: "call", kind: "machine" } }, origin), 42),
  ).toEqual({
    chat_id: 42,
    text: "Add a machine",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:8" },
          { text: "Add it", url: "https://lumkin.example/asks/8" },
        ],
      ],
    },
  });
});

it("sends the owner straight to the page that needs them", () => {
  const ask = asked({
    id: "8",
    toolCallId: "call",
    kind: "hand-over",
    message: "To book a table for Friday.",
    needs: "sign-in",
    site: "example.com",
  });

  expect(draw(Cards.cardFor(en, { ...ask, thread: "t1" }, origin), 42)).toMatchObject({
    text: "Sign in to example.com\n\nTo book a table for Friday.",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Not now" }, { text: "Open the page", url: "https://lumkin.example/live/t1" }],
      ],
    },
  });
});

it("sends the owner to Lumkin's page to paste what a script needs, and says why", () => {
  const credential = {
    variable: "PLANNER_TOKEN",
    name: "Planner token",
    addresses: ["planner.example.com"],
    asksFor: "value",
  } as const;
  const ask = asked({
    id: "8",
    toolCallId: "call",
    kind: "credentials",
    message: "To check your rota.",
    credentials: [credential],
  });

  expect(draw(Cards.cardFor(en, ask, origin), 42)).toMatchObject({
    text: "Lumkin needs your Planner token\n\nTo check your rota.",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Not now" }, { text: "Set it up", url: "https://lumkin.example/asks/8" }],
      ],
    },
  });
});

it("sends the owner to Lumkin's page to connect the app, with no code in the chat", () => {
  expect(
    draw(Cards.cardFor(en, { ask: { id: "8", toolCallId: "call", kind: "ios" } }, origin), 42),
  ).toMatchObject({
    text: "Sign in on another device",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Not now" }, { text: "Set it up", url: "https://lumkin.example/asks/8" }],
      ],
    },
  });
});

it("sends the owner to Lumkin's page for the key that large files need", () => {
  expect(
    draw(
      Cards.cardFor(en, { ask: { id: "8", toolCallId: "call", kind: "large-files" } }, origin),
      42,
    ),
  ).toMatchObject({
    text: "Telegram only lets bots download files up to 20 MB, unless you give me your Telegram API key. You set that up once on Lumkin's page.",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:8" },
          { text: "Set it up", url: "https://lumkin.example/asks/8" },
        ],
      ],
    },
  });
});

it.each(["button", "text"] as const)(
  "opens Google's page to turn Drive on, linked as a %s, and says once it's on",
  (pageLinked) => {
    const page = "https://console.cloud.google.com/flows/enableapi?apiid=drive.googleapis.com";
    const ask = asked({ id: "7", toolCallId: "call", kind: "google-drive", page });
    const card = JSON.stringify(draw(Cards.cardFor(en, ask, origin), 42, pageLinked));

    expect(card).toContain("Turn on Google Drive? Once, for everyone here.");
    expect(card).toContain(page);
    expect(after("accepted", ask)).toBe("Google Drive is on.");
  },
);

it("asks to read Drive, and says that means every file", () => {
  const ask = asked({
    id: "7",
    toolCallId: "call",
    kind: "permission",
    service: "google",
    account: "ana@example.com",
    permission: "read_files",
  });

  expect(draw(Cards.cardFor(en, ask, origin), 42).text).toBe(
    "Let me read your Drive? Every file, in ana@example.com.",
  );
});

it.each(["button", "text"] as const)(
  "sends the owner to Lumkin's page for their sign-ins, linked as a %s, and says when they're done",
  (pageLinked) => {
    const ask = asked({ id: "7", toolCallId: "call", kind: "sign-ins" });
    const card = draw(Cards.cardFor(en, ask, origin), 42, pageLinked);

    expect(JSON.stringify(card)).toContain("https://lumkin.example/asks/7");
    expect(after("accepted", ask)).toMatch(/^Where you're signed in[^]*\n\nDone\.$/);
  },
);

it("sends the owner to Lumkin's page for an invite's link, and says when they joined", () => {
  const ask = asked({ id: "9", toolCallId: "call", kind: "invite", name: "Ana & Co" });
  const card = draw(Cards.cardFor(en, ask, origin), 42);

  expect(card).toMatchObject({
    text: "Invite Ana &amp; Co",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Not now" }, { text: "Get the link", url: "https://lumkin.example/asks/9" }],
      ],
    },
  });
  expect(after("accepted", ask)).toMatch(/Joined\.$/);
});

const transcribing = (
  local: typeof LocalTranscriptionStatus.Type,
  pageLinked: "button" | "text" = "button",
) =>
  draw(
    Cards.cardFor(
      en,
      { ask: { id: "4", toolCallId: "call", kind: "transcription", message }, local },
      origin,
    ),
    42,
    pageLinked,
  );
const model =
  '<a href="https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano">Cohere Transcribe 2 Nano</a>';
const cloudflare = { text: "Use Cloudflare", url: "https://lumkin.example/asks/4#cloudflare" };
const notNow = { text: "Not now", callback_data: "no:4" };

it("recommends what transcribes on the server, and offers Cloudflare", () => {
  expect(transcribing({ _tag: "Absent" })).toEqual({
    chat_id: 42,
    text: `Dinner is in Ana's &lt;shared&gt; calendar. Let me in?\n\nI recommend ${model}, which runs free on your server, in <a href="https://docs.cohere.com/docs/transcribe">14 languages</a>.`,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: {
      inline_keyboard: [[{ text: "Download", callback_data: "download:4" }, cloudflare], [notNow]],
    },
  });
  expect(transcribing({ _tag: "Ready" }).reply_markup?.inline_keyboard[0]?.[0]).toEqual({
    text: "Use it",
    callback_data: "download:4",
  });
  expect(transcribing({ _tag: "DoesNotFit" })).toMatchObject({
    text: "Dinner is in Ana's &lt;shared&gt; calendar. Let me in?",
    reply_markup: { inline_keyboard: [[notNow, { text: "Set it up" }]] },
  });
});

it("shows a download that's running or stopped, the same however far it is", () => {
  const running = transcribing({ _tag: "Downloading", received: 1, total: null });

  expect(running).toEqual(transcribing({ _tag: "Downloading", received: 200, total: 336 }));
  expect(running).toMatchObject({
    text: `Downloading ${model} to your server. I'll tell you when it's ready.`,
    reply_markup: { inline_keyboard: [[{ text: "Cancel", callback_data: "stop:4" }, cloudflare]] },
  });
  expect(transcribing({ _tag: "DownloadFailed" })).toMatchObject({
    text: `The download of ${model} stopped.`,
    reply_markup: {
      inline_keyboard: [[{ text: "Try again", callback_data: "download:4" }, cloudflare], [notNow]],
    },
  });
  expect(
    after("accepted", {
      ask: { id: "4", toolCallId: "call", kind: "transcription" },
      local: { _tag: "Downloading", received: 1, total: null },
    }),
  ).toBe("I can transcribe audio now.");
});

it("writes out Cloudflare's address when Telegram won't take it as a button", () => {
  const card = transcribing({ _tag: "Absent" }, "text");

  expect(card.text).toMatch(
    /Or use Cloudflare on Lumkin's page:\n\n<code>https:\/\/lumkin\.example\/asks\/4#cloudflare<\/code>$/,
  );
  expect(card.reply_markup?.inline_keyboard).toEqual([
    [{ text: "Download", callback_data: "download:4" }],
    [notNow],
  ]);
});

it("shows the page's address when Telegram won't take it as a button", () => {
  expect(draw(Cards.cardFor(en, toConnect("google"), origin), 42, "text")).toEqual({
    chat_id: 42,
    text: "Dinner is in Ana's &lt;shared&gt; calendar. Let me in?\n\n<code>https://lumkin.example/asks/4</code>",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Not now", callback_data: "no:4" }]] },
  });
});

it("names a card asked for before Lumkin wrote its own words", () => {
  const ask = { id: "4", toolCallId: "call", kind: "google" } as const;

  expect(draw(Cards.cardFor(en, asked(ask), origin), 42).text).toBe("Connect Google");
  expect(draw(Cards.cardFor(zhHans, asked(ask), origin), 42).text).toBe("连接 Google");
});

it("escapes what the card says", () => {
  expect(
    draw(
      Cards.cardFor(
        en,
        {
          ask: {
            id: "6",
            toolCallId: "call",
            kind: "switch-model",
            to: { provider: "openai_api", name: "a<b>&c" },
          },
        },
        origin,
      ),
      42,
    ).text,
  ).toBe("Switch to a&lt;b&gt;&amp;c? It applies from your next message, in every thread.");
});

it("asks before a calendar or a nook is shared, with a button to allow it", () => {
  const sharing = (what: Extract<typeof Ask.Type, { kind: "share" }>["what"]) =>
    draw(
      Cards.cardFor(
        en,
        {
          ask: {
            id: "8",
            toolCallId: "call",
            kind: "share",
            what,
            with: { kind: "group", id: "9", name: "Weekend trip" },
          },
        },
        origin,
      ),
      42,
    );

  expect(
    sharing({ kind: "calendar", id: "1", name: "Family", level: "details", newEventsHere: false }),
  ).toEqual({
    chat_id: 42,
    text: "Share the Family calendar with Weekend trip? Everyone there can see what's on it.",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:8" },
          { text: "Allow", callback_data: "allow:8" },
        ],
      ],
    },
  });
  expect(sharing({ kind: "nook", id: "2", name: "Shopping list", level: "use" }).text).toBe(
    "Share Shopping list with Weekend trip? Everyone there can see and change what's in it.",
  );
});

it("says how a card was answered, from the recorded answer", () => {
  const said = "Dinner is in Ana's &lt;shared&gt; calendar. Let me in?";

  expect(after("declined", toConnect("google"))).toBe(`${said}\n\nNot now.`);
  expect(after("closed", toConnect("google"))).toBe(`${said}\n\nClosed.`);
  expect(after("accepted", toConnect("google"))).toBe(`${said}\n\nConnected.`);
  expect(after("accepted", toConnect("search"))).toMatch(/\n\nConnected\.$/);
  expect(after("declined", toSwitch)).toMatch(/\n\nNot now\.$/);
  expect(after("accepted", toSwitch)).toMatch(/\n\nSwitched\.$/);
});

it("keeps the same drawing of a card until what it shows changes", () => {
  const kept = (words: typeof en, ask: Asked) =>
    Cards.payloadFor(words, ask, Cards.cardFor(words, ask, origin));
  const connect = kept(en, toConnect("google"));

  expect(kept(en, toConnect("google"))).toBe(connect);
  expect(kept(en, toSwitch)).not.toBe(connect);
  expect(kept(zhHans, toConnect("google"))).not.toBe(connect);
});

it("asks and closes in the owner's language", () => {
  const ask = asked({
    id: "9",
    toolCallId: "call",
    kind: "disconnect",
    from: { kind: "machine", id: "3", name: "optiplex" },
  });
  const asking = Cards.cardFor(zhHans, ask, origin);
  const card = draw(asking, 42);
  const payload = Cards.payloadFor(zhHans, ask, asking);
  const answered = { payload, accepted: true, closed: false };

  expect(card.reply_markup?.inline_keyboard[0]?.map(({ text }) => text)).toEqual([
    zhHans.buttonsNotNow,
    zhHans.buttonsRemove,
  ]);
  expect(draw(Cards.closedCard(zhHans, answered), 42).text).toBe(
    `${card.text}\n\n${zhHans.channelRemoved}`,
  );
});

const toDisconnect = (from: typeof Disconnecting.Type) =>
  asked({ id: "9", toolCallId: "call", kind: "disconnect", from });
const disconnecting = (from: typeof Disconnecting.Type) =>
  draw(Cards.cardFor(en, toDisconnect(from), origin), 42);

it("says what disconnecting changes, with a Disconnect button", () => {
  const account = { kind: "google", account: "ana@example.com", usedByOthers: false } as const;
  const google = disconnecting(account);
  const model = { kind: "model", provider: "openai_api" } as const;

  expect(google.text).toMatch(/^Disconnect ana@example.com\? I won't be able to use its Gmail/);
  expect(google.reply_markup?.inline_keyboard).toEqual([
    [
      { text: "Not now", callback_data: "no:9" },
      { text: "Disconnect", callback_data: "disconnect:9" },
    ],
  ]);
  expect(after("accepted", toDisconnect(account))).toMatch(/\n\nDisconnected\.$/);
  const quiet =
    "Disconnect @lumkin_home_bot?\n\nThis chat goes quiet: your messages here won't reach me, and I can't reply. You can still find me on Lumkin's page.";
  const telegram = { kind: "telegram", account: "lumkin_home_bot" } as const;

  expect(disconnecting({ ...telegram, ends: "bot" }).text).toBe(quiet);
  expect(disconnecting({ ...telegram, ends: "pairing" }).text).toBe(quiet);
  expect(disconnecting({ ...telegram, ends: "everyone" }).text).toBe(
    `${quiet} It goes quiet for everyone else here too.`,
  );
  expect(disconnecting({ ...model, inUse: true, next: "claude_plan" }).text).toMatch(
    /^Disconnect your OpenAI API key\? I'll think with your Claude plan instead\.\n\n/,
  );
  expect(disconnecting({ ...model, inUse: false, next: "claude_plan" }).text).toMatch(
    /^Disconnect your OpenAI API key\? I'm not using it now, so my replies don't change\.\n\n/,
  );
  expect(disconnecting({ ...model, inUse: true, next: null }).text).toContain(
    "Disconnect your OpenAI API key? It's the only one connected, so I can't reply anywhere until you connect another on Lumkin's page.",
  );
});

it("asks for one more permission, with an Allow button that opens Lumkin's page", () => {
  const ask = {
    id: "9",
    toolCallId: "call",
    kind: "permission",
    service: "google",
    account: "ana@example.com",
    permission: "write_drafts",
  } as const;
  const card = draw(Cards.cardFor(en, { ask }, origin), 42);
  const written = draw(Cards.cardFor(en, { ask }, origin), 42, "text");
  const question =
    "Let me write drafts in ana@example.com? Google's page also mentions sending, but I only send what you've approved.";

  expect(card.text).toBe(question);
  expect(card.reply_markup?.inline_keyboard).toEqual([
    [
      { text: "Not now", callback_data: "no:9" },
      { text: "Allow", url: `${origin}/asks/9` },
    ],
  ]);
  expect(written.text).toBe(
    `${question}\n\nYou can allow it on Lumkin's page:\n\n<code>${origin}/asks/9</code>`,
  );
  expect(after("accepted", asked(ask))).toMatch(/\n\nAllowed\.$/);
});

it("says what stops when a credential is removed", () => {
  const from = { kind: "credential", variable: "A", group: null, name: "Planner token" } as const;

  expect(disconnecting(from).text).toBe(`Remove Planner token? ${en.disconnectCredentialFacts}`);
  expect(after("accepted", toDisconnect(from))).toMatch(/\n\nRemoved\.$/);
});

it("asks before removing a machine, with a Remove button", () => {
  const machine = { kind: "machine", id: "3", name: "optiplex" } as const;
  const card = disconnecting(machine);

  expect(card.text).toBe(
    "Remove optiplex? It disconnects now, and can't connect again unless you add it again.",
  );
  expect(card.reply_markup?.inline_keyboard).toEqual([
    [
      { text: "Not now", callback_data: "no:9" },
      { text: "Remove", callback_data: "disconnect:9" },
    ],
  ]);
  expect(after("accepted", toDisconnect(machine))).toMatch(/\n\nRemoved\.$/);
});

const failed = (
  reason: string,
  resetAt: number | null = null,
  provider: Provider = "openai_api",
) => ({
  message: "Incorrect API key provided.",
  reason,
  provider,
  ...(resetAt === null ? {} : { resetAt }),
});
const now = 1_800_000_000_000;

it("tells the owner on Telegram why Lumkin couldn't reply", () => {
  expect(draw(Cards.failureNotice(en, failed("InternalProviderError"), origin, now), 42)).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin couldn't reply. OpenAI had a problem on its side. Send a message to try again.",
    parse_mode: "HTML",
  });
  expect(
    draw(Cards.failureNotice(en, failed("RateLimitError", now + 5 * 60_000), origin, now), 42).text,
  ).toBe(
    "⚠️ Lumkin couldn't reply. OpenAI has had too many requests. It asked to wait about 5 minutes. Send a message then to try again.",
  );
  expect(draw(Cards.failureNotice(en, null, origin, now), 42).text).toBe(
    "⚠️ Lumkin couldn't finish this. Send a message to try again.",
  );
  expect(draw(Cards.failureNotice(en, failed("SomethingNew"), origin, now), 42).text).toBe(
    "⚠️ Lumkin couldn't reply. OpenAI couldn't answer this. Send a message to try again.\n\nIncorrect API key provided.",
  );
});

it("links Lumkin's page when the model needs connecting again", () => {
  expect(draw(Cards.failureNotice(en, failed("AuthenticationError"), origin, now), 42)).toEqual({
    chat_id: 42,
    text: "⚠️ OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page, then send a message to carry on.",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Reconnect", url: origin }]] },
  });
  expect(
    draw(Cards.failureNotice(en, failed("AuthenticationError"), origin, now), 42, "text").text,
  ).toBe(
    "⚠️ OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page, then send a message to carry on:\n\n<code>https://lumkin.example</code>",
  );
});

it("words the ChatGPT plan's limit and lapsed sign-in as a plan's", () => {
  const chatGpt = (reason: string) => failed(reason, null, "chatgpt_plan");

  expect(draw(Cards.failureNotice(en, chatGpt("QuotaExhaustedError"), origin, now), 42).text).toBe(
    "⚠️ Lumkin couldn't reply. You've reached your ChatGPT plan's usage limit. Send a message once it resets to carry on.",
  );
  expect(draw(Cards.failureNotice(en, chatGpt("AuthenticationError"), origin, now), 42)).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin isn't signed in to your ChatGPT plan any more. Reconnect on Lumkin's page, then send a message to carry on.",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Reconnect", url: origin }]] },
  });
});

it("tells the owner what went wrong in a group, without what to send next", () => {
  expect(
    draw(
      Cards.groupFailureNotice(en, failed("InternalProviderError"), origin, now, "Dinner club"),
      42,
    ),
  ).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin couldn't reply in “Dinner club”. OpenAI had a problem on its side.",
    parse_mode: "HTML",
  });
  expect(draw(Cards.groupFailureNotice(en, null, origin, now, null), 42).text).toBe(
    "⚠️ Lumkin couldn't reply in a group.",
  );
  expect(
    draw(Cards.groupFailureNotice(en, failed("SomethingNew"), origin, now, "<b>Us</b>"), 42).text,
  ).toBe(
    "⚠️ Lumkin couldn't reply in “&lt;b&gt;Us&lt;/b&gt;”. OpenAI couldn't answer this.\n\nIncorrect API key provided.",
  );
  expect(
    draw(
      Cards.groupFailureNotice(en, failed("AuthenticationError"), origin, now, "Dinner club"),
      42,
    ),
  ).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin couldn't reply in “Dinner club”. OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page.",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Reconnect", url: origin }]] },
  });
  expect(
    draw(
      Cards.groupFailureNotice(en, failed("AuthenticationError"), origin, now, "Dinner club"),
      42,
      "text",
    ).text,
  ).toBe(
    "⚠️ Lumkin couldn't reply in “Dinner club”. OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page.\n\n<code>https://lumkin.example</code>",
  );
});

it("says which reminder didn't finish and why, without asking for a message", () => {
  const limit = failed("QuotaExhaustedError", now + 3 * 60 * 60_000, "claude_plan");
  const notice = (why: Parameters<typeof Cards.runFailureNotice>[2]) =>
    draw(Cards.runFailureNotice(en, "Bins <1>", why, origin, now), 42);

  expect(notice(limit).text).toBe(
    "⚠️ Bins &lt;1&gt; didn't finish. You've reached your Claude plan's usage limit. It resets in about 3 hours.",
  );
  expect(notice(null).text).toBe("⚠️ Bins &lt;1&gt; didn't finish.");
  expect(notice(failed("AuthenticationError"))).toMatchObject({
    text: "⚠️ Bins &lt;1&gt; didn't finish. OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page.",
    reply_markup: { inline_keyboard: [[{ text: "Reconnect", url: origin }]] },
  });
});

it("keeps the reason a group's reminder failed out of the group", () => {
  const limit = failed("QuotaExhaustedError", now + 3 * 60 * 60_000, "claude_plan");

  expect(
    draw(Cards.groupFailedNotice(en, null, { message: "", reason: "ContentPolicyError" }), 42).text,
  ).toBe("⚠️ Lumkin couldn't answer that. Try putting it another way.");
  expect(
    draw(Cards.groupFailedNotice(en, null, { message: "", reason: "TimeoutError" }), 42).text,
  ).toBe("⚠️ Lumkin couldn't answer that. Try again later.");
  expect(draw(Cards.groupFailedNotice(en, "Bins <1>"), 42).text).toBe(
    "⚠️ Bins &lt;1&gt; didn't finish.",
  );
  expect(
    draw(
      Cards.groupFailureNotice(en, limit, origin, now, "Dinner club", "Bins reminder"),
      42,
      "button",
    ).text,
  ).toBe(
    "⚠️ Bins reminder didn't finish in “Dinner club”. You've reached your Claude plan's usage limit. It resets in about 3 hours.",
  );
});

it("asks before turning off transcription, with a Turn off button", () => {
  const transcription = { kind: "transcription", keyFor: null } as const;
  const card = disconnecting(transcription);

  expect(card.text).toBe(
    "Turn off transcription? I won't be able to transcribe audio from you, or anyone you've invited.",
  );
  expect(card.reply_markup?.inline_keyboard).toEqual([
    [
      { text: "Not now", callback_data: "no:9" },
      { text: "Turn off", callback_data: "disconnect:9" },
    ],
  ]);
  expect(after("accepted", toDisconnect(transcription))).toMatch(/\n\nTurned off\.$/);
});

it("says a key it forgets still works until it's deleted where it came from", () => {
  const model = { kind: "model", inUse: false, next: "claude_plan" } as const;
  const forgets = (site: string, key: string) =>
    `\n\nI'll forget your ${site} ${key}. The ${key} itself still works until you delete it at ${site}.`;

  for (const [from, said] of [
    [{ ...model, provider: "openai_api" }, forgets("OpenAI", "key")],
    [{ ...model, provider: "anthropic_api" }, forgets("Anthropic", "key")],
    [{ kind: "search", withKey: true }, forgets("Parallel", "key")],
    [{ kind: "transcription", keyFor: "cloudflare_workers_ai" }, forgets("Cloudflare", "token")],
  ] as const) {
    expect(disconnecting(from).text.endsWith(said)).toBe(true);
  }
  for (const from of [
    { ...model, provider: "chatgpt_plan" },
    { ...model, provider: "claude_plan" },
    { kind: "transcription", keyFor: null },
  ] as const) {
    expect(disconnecting(from).text).not.toContain("forget");
  }
});

const toKeepFiles = (files: typeof FileStoreStatus.Type) =>
  asked({ id: "6", toolCallId: "call", kind: "files" }, files);
const keepingFiles = (files: typeof FileStoreStatus.Type) =>
  draw(Cards.cardFor(en, toKeepFiles(files), origin), 42);
const theServer = { kind: "server" } as const;
const theBucket = { kind: "bucket", name: "family", host: "s3.example" } as const;
const moving = {
  _tag: "Moving",
  place: theBucket,
  old: theServer,
  total: 9,
  stopped: null,
} as const;

it("sends the owner to Lumkin's page to choose a bucket, and to see a move", () => {
  const page = "https://lumkin.example/asks/6";

  expect(keepingFiles({ _tag: "Kept", place: theServer })).toMatchObject({
    text: "Where files are kept",
    reply_markup: { inline_keyboard: [[{ text: "Not now" }, { text: "Set it up", url: page }]] },
  });
  expect(keepingFiles({ ...moving, moved: 1 })).toEqual(keepingFiles({ ...moving, moved: 8 }));
  expect(keepingFiles({ ...moving, moved: 1 })).toMatchObject({
    text: "Moving your files to the bucket family. I'll tell you when it's done. You can see how far it is on Lumkin's page.",
    reply_markup: { inline_keyboard: [[{ text: "Not now" }, { text: "See it", url: page }]] },
  });
  expect(keepingFiles({ ...moving, moved: 1, stopped: "unavailable" }).text).toMatch(
    /^The bucket isn't answering, so I'll keep trying/,
  );
});

it("asks before deleting old copies, and says when they're gone", () => {
  const moved = {
    _tag: "Moved",
    place: theBucket,
    old: theServer,
    files: 9,
    size: 9,
    lost: 0,
  } as const;
  const asking = keepingFiles(moved);

  expect(asking).toMatchObject({
    text: "Your files are in the bucket family now. Delete the old copies from this server? This can't be undone.",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Keep them", callback_data: "no:6" },
          { text: "Delete them", callback_data: "clear:6" },
        ],
      ],
    },
  });
  expect(keepingFiles({ ...moved, lost: 2 }).text).toContain(
    "2 couldn't be moved, because the old copy was damaged or missing.",
  );
  expect(pressedOnAsk("clear:6")).toEqual({ answer: "deleteOldFiles", askId: "6" });
  for (const files of [moved, { _tag: "Deleting", place: theBucket, old: theServer } as const]) {
    expect(after("accepted", toKeepFiles(files))).toBe("The old copies of your files are deleted.");
  }
  expect(after("declined", toKeepFiles(moved))).toMatch(/Not now\.$/);
});

it("tells the owner what went wrong in their language", () => {
  const card = draw(Cards.failureNotice(zhHans, failed("AuthenticationError"), origin, now), 42);

  expect(card.text).toContain("OpenAI 拒绝了 Lumkin 的连接。");
  expect(card.reply_markup).toEqual({ inline_keyboard: [[{ text: "重新连接", url: origin }]] });
  expect(draw(Cards.groupFailedNotice(zhHans, "早间摘要"), 42).text).toBe(
    "⚠️ “早间摘要”没有完成。",
  );
});
