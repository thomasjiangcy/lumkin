import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { RunAutomations } from "#automations/runs.ts";
import { createEvent } from "#calendar/events.ts";
import { Telegram } from "#telegram/telegram.ts";
import { findThread } from "#external/threads.ts";
import * as LocalFiles from "#files/local.ts";
import { CarryOutHeld } from "#held/carry-out.ts";
import { setUpLooks } from "#looks/looks.ts";
import { guessTimeZone } from "#settings.ts";
import { Delivery } from "#external/delivery.ts";
import { Listening } from "#external/listening.ts";
import { MemberChannels } from "#member/channels.ts";
import { toWorkers } from "#thread/stops.ts";
import { mainThread } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { chatting } from "./chatting.ts";
import { startTelegramBot } from "./connections/telegram-api.ts";
import { calls, ConnectedToEmulator, setRules, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, NewWorkspace, serverDatabase } from "./new-database.ts";
import { ServerForOne } from "./one-person.ts";
import { soon, until } from "./waiting.ts";

const token = "123:fake";
const username = "lumkin_home_bot";
const me = 7;
const lims = -5;
const secret = "Fertility clinic";
const words = "Ana isn't free on the evening of the 12th.";
const why = "Cy asked who's free for dinner.";
const passedOn = "Not Ana, she's busy that evening.";

const Card = Schema.Struct({
  text: Schema.String,
  reply_markup: Schema.optionalKey(
    Schema.Struct({
      inline_keyboard: Schema.Array(
        Schema.Array(Schema.Struct({ text: Schema.String, callback_data: Schema.String })),
      ),
    }),
  ),
});
const isCard = Schema.is(Card);

const calling = (name: string, given: object) => [{ type: "tool_call", name, arguments: given }];

const rulesFor = (event: string) => [
  {
    id: "looks",
    match: { textContains: "You've just replied in", hasToolResult: false },
    reply: calling("thread__show_card", { words, why, from: [{ kind: "event", id: event }] }),
  },
  {
    id: "tells",
    match: { textContains: "is letting you tell this group", hasToolResult: false },
    reply: calling("thread__send_message", { text: passedOn }),
  },
  { id: "told", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
  { id: "group", reply: [{ type: "text", text: "I can't see that here." }] },
];

const pair = Effect.gen(function* () {
  const response = yield* HttpClientRequest.post("/connections/telegram/pairing").pipe(
    HttpClient.execute,
  );
  const { link } = yield* Schema.decodeUnknownEffect(Schema.Struct({ link: Schema.String }))(
    yield* response.json,
  );

  return new URL(link).searchParams.get("start") ?? "";
});

it.live("asks the owner in their own chat, and tells the group once they press Allow", () =>
  Effect.gen(function* () {
    const { url: model } = yield* startEmulator([]);
    const bot = yield* startTelegramBot(token, username);
    const { adds, says, presses, told, did } = chatting(bot, username);
    const sent = () =>
      did("sendMessage")
        .filter(({ body }) => body["chat_id"] === me)
        .map(({ body }) => body)
        .filter(isCard);
    const drawn = () =>
      did("editMessageText")
        .map(({ body }) => body)
        .filter(isCard);
    const isShown = (words: string) => until(() => drawn().at(-1)?.text.endsWith(words) === true);

    yield* Effect.gen(function* () {
      yield* guessTimeZone("Asia/Tokyo");
      const [event] = yield* createEvent(yield* mainThread(), {
        title: secret,
        starts: "2099-01-12T18:00",
      });
      yield* setRules(model, rulesFor(event?.id ?? ""));
      yield* Effect.flatMap(Telegram, ({ connect }) =>
        connect({ token: Redacted.make(token), username }),
      );
      says(me, `/start ${yield* pair}`);
      yield* until(() => told(me).length === 1);
      says(me, "Hi");
      yield* until(() => told(me).length === 2);
      adds(me, lims);
      yield* soon(findThread("telegram", String(lims)).pipe(Effect.flatMap(Effect.fromOption)));
      yield* setUpLooks();
      says(8, `@${username} Who's free for dinner on the 12th?`, lims, "The Lims");
      yield* until(() => told(lims).includes("I can't see that here."));

      yield* until(() => told(me).length === 3);
      const card = sent().at(-1);
      expect(card?.text).toBe(
        `<b>Share with The Lims?</b>\n\n${why}\n\n<blockquote>${words}</blockquote>`,
      );
      const buttons = card?.reply_markup?.inline_keyboard.flat() ?? [];
      expect(buttons.map(({ text }) => text)).toEqual(["Don't allow", "Allow", "Always allow"]);
      const [refuse, allow, always] = buttons.map((button) => button.callback_data);
      const before = told(lims);

      presses(8, refuse ?? "");
      presses(8, always ?? "");
      presses(me, always ?? "");
      yield* isShown("calendar</blockquote>");
      const asked = drawn().at(-1);
      expect(asked?.text).toContain(`<b>${secret}</b>`);
      const choices = asked?.reply_markup?.inline_keyboard.flat() ?? [];
      expect(choices.map(({ text }) => text)).toEqual(["Back", "This event", "Whole calendar"]);
      presses(me, choices[0]?.callback_data ?? "");
      yield* isShown(`${words}</blockquote>`);
      presses(me, allow ?? "");
      yield* isShown("Sharing…");
      yield* isShown("Shared");
      yield* until(() => told(lims).includes(passedOn));
      expect(told(lims)).toEqual([...before, passedOn]);
      expect(told(me)).toHaveLength(3);

      const looks = "You've just replied in";
      const tells = "is letting you tell this group";
      const heard = (yield* calls(model)).map((call) => JSON.stringify(call));
      const sees = (text: string) => heard.filter((call) => call.includes(text));
      expect(sees(looks)).toHaveLength(1);
      expect(sees(secret)).toEqual([]);
      expect(sees(why)).toEqual(sees(looks));
      expect(sees(words).filter((call) => !call.includes(tells))).toEqual(sees(looks));
    }).pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            Layer.mergeAll(Listening, Delivery, CarryOutHeld, RunAutomations).pipe(
              Layer.provide(MemberChannels),
              Layer.provideMerge(Layer.merge(ServerForOne, Workers)),
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([ConnectedToEmulator(model), toWorkers]),
              Layer.provideMerge([inProcess, toListeners, NewWorkspace]),
              Layer.provideMerge(
                inNewDataDirectory(
                  Layer.mergeAll(serverDatabase(bot.url), LocalOutputs.layer, LocalFiles.layer),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);
