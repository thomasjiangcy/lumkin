import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { HttpClient } from "effect/http";

import { readSettings as savedSettings, updateSetting as setting } from "#settings.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { readSettings } from "#tools/read-settings.ts";
import { updateSetting } from "#tools/update-setting.ts";
import { currentTime } from "#tools/current-time.ts";
import { Updates } from "#updates.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { main } from "./new-database.ts";
import { ServedLumkin } from "./one-person.ts";

const TestServer = SignedInAsOwner.pipe(Layer.provideMerge(ServedLumkin));

const settings = savedSettings();

const refused = (key: string, value: unknown) =>
  setting(key, value).pipe(
    Effect.flip,
    Effect.map((error) => (error._tag === "CantChange" ? error.why : error.message)),
  );

it("lists the settings to the model under their namespaces", () => {
  expect(updateSetting.description).toBe(
    "Changes one of the owner's settings, when they ask. A group has settings of its own, such as ambient mode, which are changed by asking you in that group. The settings:\nui: What the owner's pages show. Changing these changes nothing you do.\n- ui.show_steps: true or false. Whether the owner's page shows the steps you take for each answer: your thoughts, tool calls and what you said between them. When false, it shows only what you're doing while you work, then your answer.\n\nmodel: The model you think with.\n- model.provider: claude_plan, chatgpt_plan, anthropic_api, openai_api or google_api, once the owner has connected it. Which of the owner's connected providers you think with, in every thread. Changing it shows the owner a card to confirm the switch, which tells them what it costs, and waits for their answer.\n- model.name: a model's name, as the provider calls it, or empty for the one it was connected with. Which of the current provider's models you think with, in every thread. Changing it shows the owner a card to confirm the switch, which tells them what it costs, and waits for their answer.\n- model.reasoning_effort: low, medium, high, xhigh or max, or empty for the usual one for the model. How hard you think before answering, in every thread. Not every model takes every level. It's set back to empty when the model changes.\n\nimage_model: The model images__generate uses.\n- image_model.provider: google_api or openai_api, once the owner has connected it. Which of the owner's connected providers generates images.\n- image_model.name: a model's name, as the provider calls it, or empty for the usual one. Which of that provider's models generates images.\n\nlocale: Where the owner is, and the language they read.\n- locale.time_zone: a time zone's IANA name, like Europe/London, or empty for unknown. The owner's time zone, which current_time gives the time in. Set it when they tell you where they are.\n- locale.language: en for English, or zh-Hans for Simplified Chinese. The language of Lumkin's own words around your messages, such as buttons, cards and notices, on its page, in its app, on Telegram and on WhatsApp. Set it when they ask for that. It doesn't change what language you answer in.\n\nsearch: Searching the web.\n- search.enabled: true or false. Whether you may search the web, in every thread and group.\n\nschedule: What's set up to happen later.\n- schedule.unasked: true or false. Whether you may look things over by yourself, without being asked: across their email, calendar and chats to tell them what they should know, in each group to help the people there, and after you reply in a group, for something of theirs worth asking them to share there. Turning it off stops all of that, along with the times you set to look again. To stop it in only one place, use schedule__list instead.\n\nnotifications: How you reach the owner when they haven't just asked you something.\n- notifications.place: app or telegram or whatsapp, or empty for whichever private chat they wrote in last. Where the owner's own reminders, their scheduled work and anything you tell them unasked go, including what's already set up. Answers always go where they asked, and a group's reminders stay in the group.\n\nreleases: New versions of you.\n- releases.notify: true or false. Whether you look for new versions of yourself and show the owner a card that offers to update. Only the person who runs this server is ever shown one.",
  );
});

it.live("keeps the owner's settings, changed when they ask Lumkin, and tells the pages", () =>
  Effect.gen(function* () {
    const { listen } = yield* Updates;
    const updates = yield* listen("session");
    const heard = yield* Stream.runHead(updates).pipe(Effect.forkScoped);

    expect(yield* settings).toEqual({
      "ui.show_steps": false,
      "model.provider": "",
      "model.name": "",
      "model.reasoning_effort": "",
      "image_model.provider": "",
      "image_model.name": "",
      "locale.time_zone": "",
      "locale.language": "en",
      "search.enabled": true,
      "schedule.unasked": true,
      "notifications.place": "",
      "releases.notify": true,
    });

    expect(
      yield* updateSetting.run(
        { key: "ui.show_steps", value: true },
        { threadId: main, callId: "call" },
      ),
    ).toEqual([{ type: "text", text: "ui.show_steps is now true." }]);
    expect(yield* settings).toEqual({
      "ui.show_steps": true,
      "model.provider": "",
      "model.name": "",
      "model.reasoning_effort": "",
      "image_model.provider": "",
      "image_model.name": "",
      "locale.time_zone": "",
      "locale.language": "en",
      "search.enabled": true,
      "schedule.unasked": true,
      "notifications.place": "",
      "releases.notify": true,
    });
    expect(yield* Fiber.join(heard)).toMatchObject({ value: { type: "settings-changed" } });

    expect(
      yield* updateSetting.run(
        { key: "ui.show_steps", value: "false" },
        { threadId: main, callId: "c" },
      ),
    ).toEqual([{ type: "text", text: "ui.show_steps is now false." }]);
    expect(yield* settings).toEqual({
      "ui.show_steps": false,
      "model.provider": "",
      "model.name": "",
      "model.reasoning_effort": "",
      "image_model.provider": "",
      "image_model.name": "",
      "locale.time_zone": "",
      "locale.language": "en",
      "search.enabled": true,
      "schedule.unasked": true,
      "notifications.place": "",
      "releases.notify": true,
    });
    expect(yield* refused("ui.show_steps", "yes")).toBe(
      'ui.show_steps takes true or false, not "yes".',
    );
    expect(yield* refused("fontSize", 14)).toBe("There's no setting called fontSize.");
    expect(yield* refused("locale.language", "fr")).toBe(
      'locale.language takes en for English, or zh-Hans for Simplified Chinese, not "fr".',
    );
    expect(yield* refused("model.name", "gpt-5.4-mini")).toBe("No model is connected.");
    expect(yield* refused("model.reasoning_effort", "huge")).toBe(
      'model.reasoning_effort takes low, medium, high, xhigh or max, or empty for the usual one for the model, not "huge".',
    );
    expect(yield* refused("model.provider", "chatgpt_plan")).toBe(
      "The owner hasn't connected their ChatGPT plan, so ask them to with settings__connect. Connected: none.",
    );
    expect(yield* settings).toEqual({
      "ui.show_steps": false,
      "model.provider": "",
      "model.name": "",
      "model.reasoning_effort": "",
      "image_model.provider": "",
      "image_model.name": "",
      "locale.time_zone": "",
      "locale.language": "en",
      "search.enabled": true,
      "schedule.unasked": true,
      "notifications.place": "",
      "releases.notify": true,
    });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("reads every setting to the model, with the values really in use", () =>
  Effect.gen(function* () {
    const read = Effect.map(readSettings.run({}, { threadId: main, callId: "call" }), ([part]) =>
      part?.type === "text" ? part.text.split("\n") : [],
    );

    expect(yield* read).toEqual([
      "ui.show_steps: false (default)",
      "model.provider: not set",
      "model.name: not set",
      "model.reasoning_effort: not set",
      "image_model.provider: not set",
      "image_model.name: not set",
      "locale.time_zone: not set",
      "locale.language: en (default)",
      "search.enabled: true (default)",
      "schedule.unasked: true (default)",
      "notifications.place: not set",
      "releases.notify: true (default)",
    ]);

    yield* Effect.flatMap(OpenAiApi, ({ connect }) => connect({}));
    yield* setting("search.enabled", false);
    yield* setting("locale.time_zone", "Asia/Tokyo");

    expect(yield* read).toEqual([
      "ui.show_steps: false (default)",
      "model.provider: openai_api (default)",
      "model.name: gpt-6.2-sol (default)",
      "model.reasoning_effort: low (default)",
      "image_model.provider: not set",
      "image_model.name: not set",
      "locale.time_zone: Asia/Tokyo",
      "locale.language: en (default)",
      "search.enabled: false",
      "schedule.unasked: true (default)",
      "notifications.place: not set",
      "releases.notify: true (default)",
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("serves the page in the owner's language, whatever the browser's is", () =>
  Effect.gen(function* () {
    const languageOf = (languages: string) =>
      HttpClient.get("/", { headers: { "accept-language": languages } }).pipe(
        Effect.flatMap((response) => response.text),
        Effect.map((html) => /<html lang="([^"]*)">/.exec(html)?.[1]),
      );

    expect(yield* languageOf("zh-CN")).toBe("en");
    yield* setting("locale.language", "zh-Hans");
    expect(yield* languageOf("en-GB")).toBe("zh-Hans");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("gives the time in the owner's time zone, and asks where they are until it's known", () =>
  Effect.gen(function* () {
    const time = currentTime.run({}, { threadId: main, callId: "call" });

    expect(yield* time).toEqual([
      {
        type: "text",
        text: expect.stringMatching(
          /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z, in UTC\. The owner's time zone isn't known, so ask them where they're based and save it with settings__update\.$/,
        ),
      },
    ]);
    expect(yield* refused("locale.time_zone", "Mars/Olympus")).toBe(
      "There's no time zone called Mars/Olympus.",
    );
    expect(
      yield* updateSetting.run(
        { key: "locale.time_zone", value: "Asia/Tokyo" },
        { threadId: main, callId: "call" },
      ),
    ).toEqual([{ type: "text", text: 'locale.time_zone is now "Asia/Tokyo".' }]);
    expect(yield* time).toEqual([
      {
        type: "text",
        text: expect.stringMatching(
          /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+09:00\[Asia\/Tokyo\]$/,
        ),
      },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
