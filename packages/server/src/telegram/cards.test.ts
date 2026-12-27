import { expect, it } from "@effect/vitest";

import type { Disconnecting } from "@lumkin/api";
import type { FileStoreStatus } from "@lumkin/api/connections/file-store.ts";
import type { LocalTranscriptionStatus } from "@lumkin/api/connections/local-transcription.ts";
import { en } from "@lumkin/words/en.ts";
import { zhHans } from "@lumkin/words/zh-hans.ts";
import type { Provider } from "#model/providers.ts";
import {
  type Asked,
  cardFor,
  closedText,
  failureNotice,
  groupFailedText,
  groupFailureNotice,
  isDrawn,
  payloadFor,
  pressed,
  runFailureNotice,
} from "./cards.ts";

const origin = "https://lumkin.example";
const asked = (ask: Asked["ask"], files: Asked["files"] = null): Asked => ({ ask, files });
const toConnect = (kind: "google" | "search") => asked({ id: "4", toolCallId: "call", kind });
const toSwitch = asked({
  id: "5",
  toolCallId: "call",
  kind: "switch-model",
  to: { provider: "claude_plan", name: null },
});
const google = cardFor(en, toConnect("google"), 42, origin);
const search = cardFor(en, toConnect("search"), 42, origin);
const switching = cardFor(en, toSwitch, 42, origin);

const after = (
  answer: "accepted" | "declined" | "closed",
  ask: Asked,
  card = cardFor(en, ask, 42, origin),
) =>
  closedText(en, {
    payload: payloadFor(en, ask, card),
    accepted: answer === "accepted",
    closed: answer === "closed",
  });

it("asks with Not now, and a link to the ask's page or a Switch button", () => {
  expect(google).toEqual({
    chat_id: 42,
    text: "I need Google for this. You set it up on Lumkin's page.",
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
    cardFor(en, { ask: { id: "8", toolCallId: "call", kind: "machine" } }, 42, origin),
  ).toEqual({
    chat_id: 42,
    text: "You can add the machine from Lumkin's page.",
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

it("sends the owner to Lumkin's page to connect the app, with no code in the chat", () => {
  expect(
    cardFor(en, { ask: { id: "8", toolCallId: "call", kind: "ios" } }, 42, origin),
  ).toMatchObject({
    text: "You can connect the Lumkin app from Lumkin's page.",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Not now" }, { text: "Set it up", url: "https://lumkin.example/asks/8" }],
      ],
    },
  });
});

it("sends the owner to Lumkin's page for the key that large files need", () => {
  expect(
    cardFor(en, { ask: { id: "8", toolCallId: "call", kind: "large-files" } }, 42, origin),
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
  "sends the owner to Lumkin's page for their sign-ins, linked as a %s, and says when they're done",
  (pageLinked) => {
    const ask = asked({ id: "7", toolCallId: "call", kind: "sign-ins" });
    const card = cardFor(en, ask, 42, origin, pageLinked);

    expect(JSON.stringify(card)).toContain("https://lumkin.example/asks/7");
    expect(after("accepted", ask, card)).toMatch(
      /^You can see where you're signed in on Lumkin's page[^]*\n\nDone\.$/,
    );
  },
);

it("sends the owner to Lumkin's page for an invite's link, and says when they joined", () => {
  const ask = asked({ id: "9", toolCallId: "call", kind: "invite", name: "Ana & Co" });
  const card = cardFor(en, ask, 42, origin);

  expect(card).toMatchObject({
    text: "The link to send Ana &amp; Co is on Lumkin's page.",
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
  cardFor(
    en,
    { ask: { id: "4", toolCallId: "call", kind: "transcription" }, local },
    42,
    origin,
    pageLinked,
  );
const model =
  '<a href="https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano">Cohere Transcribe 2 Nano</a>';
const cloudflare = { text: "Use Cloudflare", url: "https://lumkin.example/asks/4#cloudflare" };
const notNow = { text: "Not now", callback_data: "no:4" };

it("recommends what transcribes on the server, and offers Cloudflare", () => {
  expect(transcribing({ _tag: "Absent" })).toEqual({
    chat_id: 42,
    text: `I need a model to transcribe audio. I recommend ${model}, which runs free on your server, in <a href="https://docs.cohere.com/docs/transcribe">14 languages</a>.`,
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
    text: "I can't transcribe audio yet. You can turn that on from Lumkin's page.",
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
  expect(
    cardFor(en, { ask: { id: "4", toolCallId: "call", kind: "google" } }, 42, origin, "text"),
  ).toEqual({
    chat_id: 42,
    text: "I need Google for this. You set it up on Lumkin's page.\n\n<code>https://lumkin.example/asks/4</code>",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Not now", callback_data: "no:4" }]] },
  });
});

it("doesn't name the search service on the card for more searches", () => {
  expect(search).toEqual({
    chat_id: 42,
    text: "I can search the web more with an account of your own. You set it up on Lumkin's page.",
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
});

it("escapes what the card says", () => {
  expect(
    cardFor(
      en,
      {
        ask: {
          id: "6",
          toolCallId: "call",
          kind: "switch-model",
          to: { provider: "openai_api", name: "a<b>&c" },
        },
      },
      42,
      origin,
    ).text,
  ).toBe("Switch to a&lt;b&gt;&amp;c? It applies from your next message, in every thread.");
});

it("says how a card was answered, from the recorded answer", () => {
  const said = "I need Google for this. You set it up on Lumkin's page.";

  expect(after("declined", toConnect("google"))).toBe(`${said}\n\nNot now.`);
  expect(after("closed", toConnect("google"))).toBe(`${said}\n\nClosed.`);
  expect(after("accepted", toConnect("google"))).toBe(`${said}\n\nConnected.`);
  expect(after("accepted", toConnect("search"))).toMatch(/\n\nConnected\.$/);
  expect(after("declined", toSwitch)).toMatch(/\n\nNot now\.$/);
  expect(after("accepted", toSwitch)).toMatch(/\n\nSwitched\.$/);
});

it("closes a card sent before its closing text was kept with it", () => {
  const payload = JSON.stringify(google);

  expect(closedText(en, { payload, accepted: true, closed: false })).toBe(
    `${google.text}\n\nDone.`,
  );
  expect(isDrawn(payload, google)).toBe(true);
});

it("draws a card again only when what it shows changed", () => {
  const payload = payloadFor(en, toConnect("google"), google);

  expect(isDrawn(payload, google)).toBe(true);
  expect(isDrawn(payload, search)).toBe(false);
  expect(isDrawn(payload, cardFor(zhHans, toConnect("google"), 42, origin))).toBe(false);
});

it("asks and closes in the owner's language", () => {
  const ask = asked({
    id: "9",
    toolCallId: "call",
    kind: "disconnect",
    from: { kind: "machine", id: "3", name: "optiplex" },
  });
  const card = cardFor(zhHans, ask, 42, origin);
  const payload = payloadFor(zhHans, ask, card);

  expect(card.reply_markup?.inline_keyboard[0]?.map(({ text }) => text)).toEqual([
    zhHans.buttonsNotNow,
    zhHans.buttonsRemove,
  ]);
  expect(closedText(zhHans, { payload, accepted: true, closed: false })).toBe(
    `${card.text}\n\n${zhHans.telegramChatRemoved}`,
  );
});

const toDisconnect = (from: typeof Disconnecting.Type) =>
  asked({ id: "9", toolCallId: "call", kind: "disconnect", from });
const disconnecting = (from: typeof Disconnecting.Type) =>
  cardFor(en, toDisconnect(from), 42, origin);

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
  const card = cardFor(en, { ask }, 42, origin);
  const written = cardFor(en, { ask }, 42, origin, "text");
  const question =
    "Let me write drafts in ana@example.com? Google's page also mentions sending, but I can't send email.";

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
  for (const sent of [card, written]) {
    expect(after("accepted", asked(ask), sent)).toMatch(/\n\nAllowed\.$/);
  }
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

it("reads which button was pressed for which ask", () => {
  expect(pressed("no:4")).toEqual({ answer: "decline", askId: "4" });
  expect(pressed("switch:5")).toEqual({ answer: "switch", askId: "5" });
  expect(pressed("search:7")).toBeNull();
  expect(pressed("disconnect:9")).toEqual({ answer: "disconnect", askId: "9" });
  expect(pressed("constructor:9")).toBeNull();
  expect(pressed("switch:")).toBeNull();
  expect(pressed(undefined)).toBeNull();
});

const failed = (
  reason: string,
  resetAt: number | null = null,
  provider: Provider = "openai_api",
) => ({
  message: "Incorrect API key provided.",
  retryable: false,
  reason,
  provider,
  ...(resetAt === null ? {} : { resetAt }),
});
const now = 1_800_000_000_000;

it("tells the owner on Telegram why Lumkin couldn't reply", () => {
  expect(failureNotice(en, failed("InternalProviderError"), 42, origin, now)).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin couldn't reply. OpenAI had a problem on its side. Send a message to try again.",
    parse_mode: "HTML",
  });
  expect(failureNotice(en, failed("RateLimitError", now + 5 * 60_000), 42, origin, now).text).toBe(
    "⚠️ Lumkin couldn't reply. OpenAI has had too many requests. It asked to wait about 5 minutes. Send a message then to try again.",
  );
  expect(failureNotice(en, null, 42, origin, now).text).toBe(
    "⚠️ Lumkin couldn't finish this. Send a message to try again.",
  );
  expect(failureNotice(en, failed("SomethingNew"), 42, origin, now).text).toBe(
    "⚠️ Lumkin couldn't reply. OpenAI couldn't answer this. Send a message to try again.\n\nIncorrect API key provided.",
  );
});

it("links Lumkin's page when the model needs connecting again", () => {
  expect(failureNotice(en, failed("AuthenticationError"), 42, origin, now)).toEqual({
    chat_id: 42,
    text: "⚠️ OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page, then send a message to carry on.",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Reconnect", url: origin }]] },
  });
  expect(failureNotice(en, failed("AuthenticationError"), 42, origin, now, "text").text).toBe(
    "⚠️ OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page, then send a message to carry on:\n\n<code>https://lumkin.example</code>",
  );
});

it("words the ChatGPT plan's limit and lapsed sign-in as a plan's", () => {
  const chatGpt = (reason: string) => failed(reason, null, "chatgpt_plan");

  expect(failureNotice(en, chatGpt("QuotaExhaustedError"), 42, origin, now).text).toBe(
    "⚠️ Lumkin couldn't reply. You've reached your ChatGPT plan's usage limit. Send a message once it resets to carry on.",
  );
  expect(failureNotice(en, chatGpt("AuthenticationError"), 42, origin, now)).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin isn't signed in to your ChatGPT plan any more. Reconnect on Lumkin's page, then send a message to carry on.",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Reconnect", url: origin }]] },
  });
});

it("tells the owner what went wrong in a group, without what to send next", () => {
  expect(
    groupFailureNotice(en, failed("InternalProviderError"), 42, origin, now, "Dinner club"),
  ).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin couldn't reply in “Dinner club”. OpenAI had a problem on its side.",
    parse_mode: "HTML",
  });
  expect(groupFailureNotice(en, null, 42, origin, now, null).text).toBe(
    "⚠️ Lumkin couldn't reply in a group.",
  );
  expect(groupFailureNotice(en, failed("SomethingNew"), 42, origin, now, "<b>Us</b>").text).toBe(
    "⚠️ Lumkin couldn't reply in “&lt;b&gt;Us&lt;/b&gt;”. OpenAI couldn't answer this.\n\nIncorrect API key provided.",
  );
  expect(
    groupFailureNotice(en, failed("AuthenticationError"), 42, origin, now, "Dinner club"),
  ).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin couldn't reply in “Dinner club”. OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page.",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Reconnect", url: origin }]] },
  });
  expect(
    groupFailureNotice(en, failed("AuthenticationError"), 42, origin, now, "Dinner club", "text")
      .text,
  ).toBe(
    "⚠️ Lumkin couldn't reply in “Dinner club”. OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page.\n\n<code>https://lumkin.example</code>",
  );
});

it("says which reminder didn't finish and why, without asking for a message", () => {
  const limit = failed("QuotaExhaustedError", now + 3 * 60 * 60_000, "claude_plan");
  const notice = (why: Parameters<typeof runFailureNotice>[2]) =>
    runFailureNotice(en, "Bins <1>", why, 42, origin, now);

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

  expect(groupFailedText(en, "Bins <1>")).toBe("⚠️ Bins &lt;1&gt; didn't finish.");
  expect(
    groupFailureNotice(en, limit, 42, origin, now, "Dinner club", "button", "Bins reminder").text,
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
  cardFor(en, toKeepFiles(files), 42, origin);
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
    text: "You can keep the files people send in your own S3-compatible bucket. You set it up on Lumkin's page.",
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
  expect(pressed("clear:6")).toEqual({ answer: "deleteOldFiles", askId: "6" });
  for (const files of [moved, { _tag: "Deleting", place: theBucket, old: theServer } as const]) {
    expect(after("accepted", toKeepFiles(files))).toBe("The old copies of your files are deleted.");
  }
  expect(after("declined", toKeepFiles(moved))).toMatch(/Not now\.$/);
});

it("tells the owner what went wrong in their language", () => {
  const card = failureNotice(zhHans, failed("AuthenticationError"), 42, origin, now);

  expect(card.text).toContain("OpenAI 拒绝了 Lumkin 的连接。");
  expect(card.reply_markup).toEqual({ inline_keyboard: [[{ text: "重新连接", url: origin }]] });
  expect(groupFailedText(zhHans, "早间摘要")).toBe("⚠️ “早间摘要”没有完成。");
});
