import { randomUUID } from "node:crypto";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Clock, Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Telegram } from "#telegram/telegram.ts";
import { findThread } from "#external/threads.ts";
import * as LocalFiles from "#files/local.ts";
import { hold } from "#held/actions.ts";
import { CarryOutHeld } from "#held/carry-out.ts";
import { Delivery } from "#external/delivery.ts";
import { Listening } from "#external/listening.ts";
import { MemberChannels } from "#member/channels.ts";
import { threadChanged } from "#thread/events.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { chatting } from "./chatting.ts";
import { startGmailSending } from "./connections/gmail-sending-server.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./connections/google-api.ts";
import { startTelegramBot } from "./connections/telegram-api.ts";
import { ConnectedToEmulator, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, NewWorkspace, serverDatabase } from "./new-database.ts";
import { ServerForOne } from "./one-person.ts";
import { until } from "./waiting.ts";

const returnAddress = "http://localhost/connections/google/finish";
const token = "123:fake";
const username = "lumkin_home_bot";
const me = 7;
const email = { to: ["cy@example.com"], subject: "Dinner", text: "Is 7pm still fine?" };

const Card = Schema.Struct({
  text: Schema.String,
  message_id: Schema.optionalKey(Schema.Int),
  reply_markup: Schema.optionalKey(
    Schema.Struct({
      inline_keyboard: Schema.Array(
        Schema.Array(Schema.Struct({ text: Schema.String, callback_data: Schema.String })),
      ),
    }),
  ),
});
const isCard = Schema.is(Card);

const rules = [
  {
    id: "write",
    match: { hasToolResult: false },
    reply: [{ type: "tool_call", name: "email__compose", arguments: email }],
  },
  { id: "say", match: { hasToolResult: true }, reply: [{ type: "text", text: "How's this?" }] },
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

it.live("sends an email from Telegram, exactly as shown, once the owner says so there", () =>
  Effect.gen(function* () {
    const { url: model } = yield* startEmulator(rules);
    const google = yield* startGoogleApi(returnAddress);
    const gmail = yield* startGmailSending(google.url);
    const bot = yield* startTelegramBot(token, username);
    const { says, presses, told, did } = chatting(bot, username);
    const drawn = () =>
      did("editMessageText")
        .map(({ body }) => body)
        .filter(isCard);
    const latest = () => drawn().at(-1);
    const press = (label: string, from: () => typeof Card.Type | undefined, by = me) => {
      const button = from()
        ?.reply_markup?.inline_keyboard.flat()
        .find(({ text }) => text === label);

      expect(button?.text).toBe(label);
      presses(by, button?.callback_data ?? "");
    };
    const saysAtTheEnd = (words: string) => until(() => latest()?.text.endsWith(words) === true);

    yield* Effect.gen(function* () {
      const { signIn, finish } = yield* Google;

      yield* Effect.flatMap(GoogleSetup, ({ saveClient }) =>
        saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
      );
      yield* finish(yield* consent((yield* signIn(returnAddress)).url, "ana@example.com"));
      yield* Effect.flatMap(Telegram, ({ connect }) =>
        connect({ token: Redacted.make(token), username }),
      );
      says(me, `/start ${yield* pair}`);
      yield* until(() => told(me).length === 1);

      says(me, "Ask Cy about dinner.");
      yield* until(() => told(me).length === 3);
      const card = did("sendMessage")
        .map(({ body }) => body)
        .filter(isCard)
        .at(-1);

      expect(told(me).slice(1)).toEqual([
        "How's this?",
        "To cy@example.com\n\n<b>Dinner</b>\n\n<blockquote>Is 7pm still fine?</blockquote>",
      ]);

      press("Send", () => card, 8);
      press("Send", () => card);
      yield* saysAtTheEnd("Sending…");
      const asTapped = drawn().length;
      press("Undo", latest);
      yield* until(() => drawn().length > asTapped);
      expect(latest()?.text).toBe(card?.text);
      expect(gmail.sent).toEqual([]);

      press("Send", latest);
      yield* saysAtTheEnd("<b>Gmail needs your OK to send this.</b>");
      press("Allow once", latest);
      yield* saysAtTheEnd("Sent");

      expect(gmail.sent).toEqual([{ to: email.to, subject: email.subject, body: email.text }]);
      expect(latest()?.reply_markup).toBeUndefined();
      expect(new Set(drawn().map(({ message_id }) => message_id)).size).toBe(1);
      expect(told(me)).toHaveLength(3);

      const { threadId } = yield* Effect.flatMap(
        findThread("telegram", String(me)),
        Effect.fromOption,
      );
      const sql = yield* SqlClient.SqlClient;
      const shows = Effect.fnUntraced(function* (callId: string, text: string, replaces?: string) {
        const held = yield* hold(
          { threadId, callId },
          {
            kind: "email",
            account: "ana@example.com",
            cc: [],
            bcc: [],
            replyTo: null,
            ...email,
            text,
          },
          replaces,
        );
        const createdAt = yield* Clock.currentTimeMillis;

        yield* Effect.forEach(
          [
            {
              type: "tool-finished",
              data: { toolCallId: callId, content: [], isError: false, held },
            },
            { type: turnFinished, data: { reason: "done" } },
          ],
          ({ type, data }) =>
            sql`insert into events ${sql.insert({
              id: randomUUID(),
              thread_id: threadId,
              type,
              data: JSON.stringify(data),
              created_at: createdAt,
            })}`,
          { discard: true },
        );
        yield* threadChanged(threadId);
        return held;
      });
      const first = yield* shows("first", "Hi Cy,\n\nIs 7pm fine?\n\nAna");
      yield* until(() => told(me).length === 4);
      yield* shows("second", "Hi Cy,\n\nIs 8pm fine?\n\nAna", first);
      yield* until(() => told(me).length === 5);
      yield* saysAtTheEnd("Earlier version");
      expect(told(me).at(-1)).toContain("<u>Is 8pm fine?</u>");

      const newest = did("sendMessage").at(-1)?.body;
      press("Discard", () => (isCard(newest) ? newest : undefined));
      yield* saysAtTheEnd("Not sent");
      expect(gmail.sent).toHaveLength(1);

      const [left] = yield* sql`select count(*) as count from external_messages
        where payload like '%blockquote%' and edited_at is null`;
      expect(left).toEqual({ count: 0 });
    }).pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            Layer.mergeAll(Listening, Delivery, CarryOutHeld).pipe(
              Layer.provide(MemberChannels),
              Layer.provideMerge(Layer.merge(ServerForOne, Workers)),
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([ConnectedToEmulator(model), toWorkers]),
              Layer.provideMerge([inProcess, toListeners, NewWorkspace]),
              Layer.provideMerge(
                inNewDataDirectory(
                  Layer.mergeAll(
                    serverDatabase(
                      bot.url,
                      undefined,
                      Google.layer.pipe(
                        Layer.provideMerge(
                          googleSetupAt(google.url, "http://127.0.0.1:9/mcp", undefined, gmail.url),
                        ),
                      ),
                    ),
                    LocalOutputs.layer,
                    LocalFiles.layer,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);
