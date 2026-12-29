import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { recordReceived, recordSent, threadFor } from "#external/threads.ts";
import { answer, approve, drop, heldIn, undo } from "#held/actions.ts";
import { carryOutDue, settleInterrupted } from "#held/carry-out.ts";
import { type Claim, claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { addInput, takeInputs } from "#thread/queue.ts";
import { inProcess } from "#thread/wakeup.ts";
import { runIteration } from "#thread/worker.ts";
import { closeCard } from "#tools/close-card.ts";
import { composeEmail } from "#tools/compose-email.ts";
import { sendCard } from "#tools/send-card.ts";
import type { ContentWithFacts, ToolFailed, AskOwner } from "#tools/tool.ts";
import { toWorkers } from "#thread/stops.ts";
import { toListeners } from "#updates.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./connections/google-api.ts";
import { choices, startGmailSending } from "./connections/gmail-sending-server.ts";
import {
  ForScripts,
  main,
  NewDatabase,
  NewWorkspace,
  OnlyOwnCalendars,
  owner,
  Servers,
  side,
} from "./new-database.ts";

const returnAddress = "http://localhost/connections/google/finish";
const ana = "ana@example.com";
const bo = "bo@example.com";

const signInAs = Effect.fnUntraced(function* (email: string, refused?: RegExp) {
  const { signIn, finish } = yield* Google;

  yield* finish(yield* consent((yield* signIn(returnAddress)).url, email, refused && { refused }));
});

const withGmail = <A, E, R>(
  test: (gmail: Effect.Success<ReturnType<typeof startGmailSending>>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { url } = yield* startGoogleApi(returnAddress);
    const gmail = yield* startGmailSending(url);

    return yield* Effect.flatMap(GoogleSetup, ({ saveClient }) =>
      saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
    ).pipe(
      Effect.andThen(test(gmail)),
      Effect.provide(
        Layer.mergeAll(Servers, ForScripts, NewWorkspace, inProcess, toWorkers).pipe(
          Layer.provideMerge(OnlyOwnCalendars),
          Layer.provideMerge(toListeners),
          Layer.provideMerge(
            Layer.fresh(Google.layer).pipe(
              Layer.provideMerge(
                googleSetupAt(url, "http://127.0.0.1:9/mcp", undefined, gmail.url),
              ),
            ),
          ),
          Layer.provideMerge(NewDatabase),
        ),
      ),
    );
  }).pipe(Effect.scoped);

const email = { to: ["cy@example.com"], subject: "Dinner", text: "Is 7pm still fine?" } as const;

type Composing = Parameters<typeof composeEmail.run>[0];

const composing = (callId: string, args: Composing = email, threadId = main) =>
  composeEmail.run(args, { threadId, callId });

const compose = (callId: string, args: Composing = email, threadId = main) =>
  Effect.map(
    composing(callId, args, threadId),
    (result) => ("held" in result ? result.held : undefined) ?? "",
  );

const refusal = <R>(
  ran: Effect.Effect<ContentWithFacts | ContentWithFacts["content"], ToolFailed | AskOwner, R>,
) =>
  Effect.map(Effect.flip(ran), (error) =>
    error._tag === "ToolFailed" ? error.message : error._tag,
  );

const held = (callId: string) =>
  Effect.map(heldIn(main, [callId]), (all) => all.find(({ toolCallId }) => toolCallId === callId));

const rightAway = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update held_actions set goes_at = 0 where state = 'going'`;
  yield* carryOutDue();
});

it.live("sends exactly what the card shows, once the owner approves and answers Google", () =>
  withGmail((gmail) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const id = yield* compose("call_1", { ...email, cc: [bo], bcc: ["dee@example.com"] });

      yield* carryOutDue();
      expect(yield* held("call_1")).toMatchObject({
        id,
        state: "waiting",
        action: {
          kind: "email",
          account: ana,
          to: email.to,
          cc: [bo],
          bcc: ["dee@example.com"],
          subject: email.subject,
          text: email.text,
          replyTo: null,
        },
      });

      expect(yield* approve(id)).toBe(true);
      expect(yield* approve(id)).toBe(false);
      yield* carryOutDue();
      expect(yield* held("call_1")).toMatchObject({ state: "going" });
      yield* rightAway;

      expect(gmail.sent).toEqual([]);
      expect(yield* held("call_1")).toMatchObject({
        state: "asked",
        question: {
          message: "**Send to cy@example.com?**",
          title: "Allow Lumkin to do this?",
          choices,
        },
      });
      expect(JSON.stringify(yield* held("call_1"))).not.toContain("resume");
      expect(yield* answer(id, "ALLOW_EVERYTHING")).toBe(false);
      expect(yield* answer(id, "ALLOW_TOOL_ALWAYS")).toBe(true);
      expect(yield* undo(id)).toBe(false);
      yield* carryOutDue();
      yield* rightAway;

      expect(gmail.sent).toEqual([
        {
          to: email.to,
          cc: [bo],
          bcc: ["dee@example.com"],
          subject: email.subject,
          body: email.text,
        },
      ]);
      expect(yield* held("call_1")).toMatchObject({
        state: "done",
        question: null,
        link: expect.stringMatching(/^https:\/\/mail\.google\.com\//),
      });
      expect(yield* approve(id)).toBe(false);
      expect(yield* drop(id)).toBe(false);

      yield* approve(yield* compose("call_2", { ...email, text: "See you there." }));
      yield* rightAway;
      expect(gmail.sent.map(({ body }) => body)).toEqual([email.text, "See you there."]);
      expect([...gmail.languages]).toEqual(["en"]);
    }),
  ),
);

it.live("sends nothing once the owner undoes, discards, says no to Google or changes it", () =>
  withGmail((gmail) =>
    Effect.gen(function* () {
      yield* signInAs(ana);

      const undone = yield* compose("undone");
      yield* approve(undone);
      expect(yield* undo(undone)).toBe(true);
      expect(yield* undo(undone)).toBe(false);
      yield* rightAway;
      expect(yield* held("undone")).toMatchObject({ state: "waiting", goesAt: null });

      const dropped = yield* compose("dropped");
      yield* approve(dropped);
      expect(yield* drop(dropped)).toBe(true);
      expect(yield* approve(dropped)).toBe(false);
      yield* rightAway;

      const denied = yield* compose("denied");
      yield* approve(denied);
      yield* rightAway;
      yield* answer(denied, "DENY_ONCE");
      yield* carryOutDue();
      expect(yield* held("denied")).toMatchObject({ state: "dropped", problem: null });

      const newer = yield* compose("newer", { ...email, text: "Is 8pm fine?", replaces: undone });
      expect(yield* held("undone")).toMatchObject({ state: "replaced", replacedBy: newer });
      expect(yield* approve(undone)).toBe(false);
      expect((yield* heldIn(main, ["newer"])).map(({ id }) => id)).toContain(undone);
      expect(yield* refusal(composing("again", { ...email, replaces: undone }))).toMatch(
        /^That card can't be replaced/,
      );
      expect(yield* refusal(composing("elsewhere", { ...email, replaces: newer }, side))).toMatch(
        /^That card can't be replaced/,
      );
      expect(yield* held("again")).toBeUndefined();
      expect(yield* compose("newer", email)).toBe(newer);

      expect(gmail.sent).toEqual([]);
    }),
  ),
);

it.live("says when it wasn't sent, and never sends again when it can't tell", () =>
  withGmail((gmail) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* signInAs(ana);
      const allowed = yield* compose("allowed");
      yield* approve(allowed);
      yield* rightAway;
      yield* answer(allowed, "ALLOW_TOOL_ALWAYS");
      yield* carryOutDue();

      const blocked = yield* compose("blocked");
      gmail.next.does = "block";
      yield* approve(blocked);
      yield* rightAway;
      expect(yield* held("blocked")).toMatchObject({
        state: "failed",
        problem: "Your administrator has blocked this.",
      });
      gmail.next.does = "work";
      expect(yield* approve(blocked)).toBe(true);
      yield* rightAway;
      expect(yield* held("blocked")).toMatchObject({ state: "done", problem: null });

      const lost = yield* compose("lost");
      gmail.next.does = "hang up after sending";
      yield* approve(lost);
      yield* rightAway;
      expect(yield* held("lost")).toMatchObject({ state: "unsure" });
      expect(yield* approve(lost)).toBe(false);

      gmail.next.does = "work";
      yield* compose("stopped");
      yield* sql`update held_actions set state = 'sending' where tool_call_id = 'stopped'`;
      yield* settleInterrupted();
      yield* carryOutDue();
      expect(yield* held("stopped")).toMatchObject({ state: "unsure" });
      expect(gmail.sent).toHaveLength(3);

      gmail.close();
      yield* approve(yield* compose("offline"));
      yield* rightAway;
      expect(yield* held("offline")).toMatchObject({
        state: "failed",
        problem: "Couldn't reach Gmail.",
      });
    }),
  ),
);

it.live("writes from an account that may, and answers in the one that got the message", () =>
  withGmail((gmail) =>
    Effect.gen(function* () {
      expect(yield* refusal(composing("none"))).toBe("No email account is connected.");
      yield* signInAs(ana, /gmail/);
      expect(yield* refusal(composing("reading"))).toMatch(
        /^The owner hasn't let you write drafts in ana@example\.com\./,
      );
      yield* signInAs(ana);
      yield* signInAs(bo);
      expect(yield* refusal(composing("either"))).toBe(
        "Say which account it's from: ana@example.com, bo@example.com.",
      );

      const reply = yield* compose("reply", { ...email, reply_to: `${bo}/welcome-Bo` });
      yield* approve(reply);
      yield* rightAway;
      yield* answer(reply, "ALLOW_ONCE");
      yield* carryOutDue();
      expect(yield* held("reply")).toMatchObject({ state: "done", action: { account: bo } });
      expect(gmail.sent).toMatchObject([{ replyToMessageId: "welcome-Bo" }]);
    }),
  ),
);

const called = (claim: Claim, toolCallId: string, heldId: string) =>
  appendEvent(claim, {
    type: "tool-finished",
    data: { toolCallId, content: [], isError: false, held: heldId },
  });

const claimed = Effect.map(claimThread(), Option.getOrThrow);

const says = Effect.fnUntraced(function* (authorId = owner, corrects?: string) {
  yield* addInput({
    threadId: main,
    data: {
      authorId,
      ...(corrects === undefined ? {} : { corrects }),
      content: [{ type: "text", text: "Send it." }],
    },
  });
  const claim = yield* claimed;
  yield* takeInputs(claim);

  return claim;
});

it.live("sends by being told only after the owner has written since seeing the card", () =>
  withGmail(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const send = (card: string, threadId = main) =>
        sendCard.run({ card }, { threadId, callId: "send" });

      const first = yield* says();
      const id = yield* compose("card");
      yield* called(first, "card", id);
      expect(yield* refusal(send(id))).toMatch(/^The owner hasn't written anything since/);
      yield* appendEvent(first, { type: turnFinished, data: { reason: "done" } });
      yield* releaseClaim(first);

      const second = yield* says();
      expect(yield* refusal(send(id, side))).toMatch(/^There's no card with that id/);
      yield* appendEvent(second, { type: turnFinished, data: { reason: "done" } });
      expect(yield* refusal(send(id))).toMatch(/^The owner hasn't written anything since/);
      yield* releaseClaim(second);

      const third = yield* says();
      yield* send(id);
      expect(yield* held("card")).toMatchObject({ state: "going" });
      yield* rightAway;
      expect(yield* refusal(send(id))).toMatch(/only they can answer it there\.$/);

      expect(
        JSON.stringify(yield* closeCard.run({ card: id }, { threadId: main, callId: "close" })),
      ).toContain("Dinner");
      expect(yield* held("card")).toMatchObject({ state: "dropped" });
      yield* releaseClaim(third);
    }),
  ),
);

it.live("in Telegram, counts only what the owner writes there after getting the card", () =>
  withGmail(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const sql = yield* SqlClient.SqlClient;
      const { id: externalThreadId } = yield* threadFor("telegram", "7", "private");
      yield* sql`update external_threads set thread_id = ${main} where id = ${externalThreadId}`;
      const hears = Effect.fnUntraced(function* (claim: Claim) {
        const [said] = yield* sql<{ readonly queueId: string }>`
          select data ->> 'queueId' as queueId from events
          where thread_id = ${claim.threadId} and type = 'input' order by seq desc limit 1`;

        yield* recordReceived({
          externalThreadId,
          externalId: said?.queueId ?? "",
          payload: {},
          ...said,
        });
      });
      const send = (card: string) => sendCard.run({ card }, { threadId: main, callId: "send" });
      const ends = Effect.fnUntraced(function* (claim: Claim) {
        yield* appendEvent(claim, { type: turnFinished, data: { reason: "done" } });
        yield* releaseClaim(claim);
      });

      const first = yield* says();
      yield* hears(first);
      const id = yield* compose("card");
      const { id: eventId } = yield* called(first, "card", id);
      yield* ends(first);

      const tooSoon = yield* says();
      yield* hears(tooSoon);
      expect(yield* refusal(send(id))).toMatch(/^The owner hasn't written anything since/);
      yield* recordSent({ externalThreadId, externalId: "card", eventId, part: 0, payload: "{}" });
      expect(yield* refusal(send(id))).toMatch(/^The owner hasn't written anything since/);
      yield* ends(tooSoon);

      const edited = yield* says(owner, main);
      expect(yield* refusal(send(id))).toMatch(/^The owner hasn't written anything since/);
      yield* ends(edited);

      const seen = yield* says();
      yield* hears(seen);
      yield* send(id);
      expect(yield* held("card")).toMatchObject({ state: "going" });
      yield* releaseClaim(seen);
    }),
  ),
);

it.live("tells Lumkin quietly that it went, and starts a turn only if something's wrong", () =>
  withGmail((gmail) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const turns: Array<string> = [];
      const step = (claim: Claim) =>
        Effect.sync(() => {
          turns.push(claim.threadId);
          return "done" as const;
        });
      const settle = Effect.gen(function* () {
        const claim = yield* claimed;
        yield* runIteration(claim, step);
        yield* releaseClaim(claim);
      });
      const told = Effect.map(readEvents(main), (events) =>
        events.flatMap(({ type, data }) => (type === "answered" ? [data] : [])),
      );

      const id = yield* compose("fine");
      yield* approve(id);
      yield* rightAway;
      yield* answer(id, "ALLOW_TOOL_ALWAYS");
      expect(Option.isNone(yield* claimThread())).toBe(true);
      yield* carryOutDue();
      yield* settle;
      expect(turns).toEqual([]);
      expect(yield* told).toEqual([
        { toolCallId: "fine", answer: "settled", result: `Card ${id} was sent.` },
      ]);
      expect(Option.isNone(yield* claimThread())).toBe(true);

      gmail.next.does = "block";
      yield* approve(yield* compose("wrong"));
      yield* rightAway;
      yield* settle;
      expect(turns).toEqual([main]);
      expect((yield* told).at(-1)?.result).toContain(
        `wasn't sent. What went wrong: "Your administrator has blocked this."`,
      );
    }),
  ),
);
