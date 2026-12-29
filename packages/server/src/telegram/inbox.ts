import { randomUUID } from "node:crypto";

import { Clock, Context, Effect, Layer, Option, Scope, Stream } from "effect";
import { SqlClient } from "effect/sql";

import type { Words } from "@lumkin/words/en.ts";
import { disconnect } from "#connections/disconnect.ts";
import { Telegram, type Update } from "#connections/telegram.ts";
import { nameGroup, setBlocked, threadFor } from "#external/threads.ts";
import { confirmSignIn } from "#login/new-sign-ins.ts";
import { endSignIn } from "#login/sessions.ts";
import { Member } from "#member/member.ts";
import { ownerId } from "#people.ts";
import { decline, nowConnected, switchModel } from "#thread/answers.ts";
import { askById } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { isOperator } from "#control/members.ts";
import { deleteOldFiles } from "#files/status.ts";
import { cancelLocal, chooseLocal } from "#transcription/local/choosing.ts";
import { Updates } from "#updates.ts";
import { ownersWords } from "#words.ts";
import { connectedResult } from "./connector.ts";
import { answer, approve, drop, openHeld, undo } from "#held/actions.ts";
import { pressed, pressedOnSignIn } from "./cards.ts";
import { pressedOnLetter } from "./letters.ts";
import { edited } from "./edits.ts";
import { pressedOnRelease } from "./release-card.ts";
import { answerRelease } from "#releases/operator.ts";
import { received, receivedInGroup, stopped } from "./messages.ts";
import { answersUntagged } from "./overheard.ts";

export type Action =
  | { readonly kind: "reply"; readonly chatId: number; readonly text: string }
  | { readonly kind: "leave"; readonly chatId: number }
  | { readonly kind: "acknowledge"; readonly id: string; readonly text?: string };

export const telegramConnected = Effect.fn("telegram.connected")(
  (username: string, groupPrivacy = false) =>
    nowConnected({ kind: "telegram", account: username }, connectedResult(username, groupPrivacy)),
);

export const largeFilesResult =
  "The owner set up downloading files over 20 MB from Telegram. Call thread__fetch_files again for the ones they sent.";

export const largeFilesAllowed = Effect.fn("telegram.largeFilesAllowed")(() =>
  nowConnected({ kind: "large-files" }, largeFilesResult),
);

const answerSignIn = Effect.fn("telegram.answerSignIn")(function* (id: string, mine: boolean) {
  const { id: memberId } = yield* Member;

  if (mine) {
    return yield* confirmSignIn(memberId, id);
  }
  const { endFor, send } = yield* Updates;
  const ended = yield* endSignIn(memberId, id);

  if (Option.isSome(ended)) {
    yield* endFor(ended.value);
    yield* send({ type: "sign-ins-changed" });
  }
});

const pressLetter = Effect.fn("telegram.pressLetter")(function* (
  pressed: NonNullable<ReturnType<typeof pressedOnLetter>>,
) {
  const { id, press } = pressed;
  const now = Effect.map(openHeld(), (all) => all.find((held) => held.id === id));

  switch (press) {
    case "approve":
      yield* approve(id);
      return {};
    case "discard":
      yield* drop(id);
      return {};
    case "undo":
      return (yield* undo(id)) || (yield* now)?.state === "waiting"
        ? {}
        : { text: (yield* ownersWords).telegramChatTooLateToUndo };
    case "share":
      yield* answer(id, pressed.choice);
      return {};
    case "answer": {
      const held = yield* now;
      const choice = held?.question?.choices[pressed.index];

      if (choice !== undefined && held?.changedAt === pressed.changedAt) {
        yield* answer(id, choice.value);
      }
      return {};
    }
  }
});

const press = Effect.fn("telegram.press")(function* (data: string | undefined) {
  const signIn = pressedOnSignIn(data);

  if (signIn !== null) {
    yield* answerSignIn(signIn.id, signIn.mine);
    return {};
  }
  const release = pressedOnRelease(data);

  if (release !== null) {
    yield* answerRelease(release.version, release.answer);
    return {};
  }
  const letter = pressedOnLetter(data);

  if (letter !== null) {
    return yield* pressLetter(letter);
  }
  const button = pressed(data);

  if (button === null) {
    return {};
  }
  const found = yield* askById(button.askId);

  if (Option.isNone(found)) {
    return {};
  }
  const { thread, ask } = found.value;

  switch (button.answer) {
    case "decline":
      yield* decline(thread, ask.toolCallId);
      return {};
    case "download":
      if (ask.kind === "transcription") {
        yield* chooseLocal(yield* Scope.Scope);
      }
      return {};
    case "stop":
      if (ask.kind === "transcription") {
        yield* cancelLocal();
      }
      return {};
    case "deleteOldFiles":
      if (ask.kind === "files" && (yield* isOperator)) {
        yield* deleteOldFiles;
      }
      return {};
    case "switch":
      yield* switchModel(thread, ask.toolCallId);
      return {};
    case "disconnect":
      return yield* disconnect(thread, ask.toolCallId).pipe(
        Effect.as({}),
        Effect.catchTag("Unreachable", () =>
          Effect.map(ownersWords, (words) => ({ text: words.telegramChatStillConnected })),
        ),
      );
  }
});

const take = Effect.fn("telegram.take")(function* (
  username: string,
  update: Update,
  overheard: Effect.Success<typeof answersUntagged>,
) {
  const {
    callback_query: query,
    my_chat_member: membership,
    edited_message: edit,
    message,
  } = update;

  if (query !== undefined) {
    return Option.some<Action>({
      kind: "acknowledge",
      id: query.id,
      ...(yield* press(query.data)),
    });
  }
  if (membership !== undefined && membership.chat.type === "private") {
    const blocked = membership.new_chat_member.status === "kicked";
    const thread = yield* setBlocked("telegram", String(membership.chat.id), blocked);

    if (Option.isSome(thread)) {
      yield* threadChanged(thread.value);
    }
    if (!blocked) {
      yield* Effect.flatMap(Updates, ({ send }) => send({ type: "sign-ins-changed" }));
    }
  } else if (membership !== undefined) {
    const { chat } = membership;
    const { id } = yield* threadFor("telegram", String(chat.id), "shared");

    if (chat.title !== undefined) {
      yield* nameGroup(id, chat.title);
    }
  } else if (edit !== undefined) {
    yield* edited(username, update);
  } else if (message !== undefined && (yield* stopped(username, update))) {
    return Option.some<Action>({
      kind: "reply",
      chatId: message.chat.id,
      text: (yield* ownersWords).threadStopped,
    });
  } else if (message?.chat.type === "private") {
    yield* received(username, update);
  } else {
    const heard = yield* receivedInGroup(username, update);

    if (Option.isSome(heard)) {
      yield* overheard(heard.value);
    }
  }
  return Option.none<Action>();
});

const knowOwner = Effect.fn("telegram.knowOwner")(function* (account: string, name: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into identities ${sql.insert({
      id: randomUUID(),
      person_id: yield* ownerId(),
      provider: "telegram",
      external_id: account,
      name,
      created_at: yield* Clock.currentTimeMillis,
    })}
    on conflict (provider, external_id) do update
      set person_id = excluded.person_id, name = excluded.name
  `;
});

type Needs = Effect.Services<
  ReturnType<typeof take> | ReturnType<typeof knowOwner> | ReturnType<typeof telegramConnected>
>;

export class Inbox extends Context.Service<
  Inbox,
  {
    readonly take: (username: string, update: Update) => Effect.Effect<Option.Option<Action>>;
    readonly knowOwner: (account: string, name: string) => Effect.Effect<void>;
    readonly connected: (username: string) => Effect.Effect<void>;
    readonly words: Effect.Effect<Words>;
  }
>()("lumkin/telegram/Inbox") {
  static readonly layer = Layer.effect(
    Inbox,
    Effect.gen(function* () {
      const context = yield* Effect.context<Needs>();
      const { changes } = yield* Telegram;
      const { send } = yield* Updates;
      const overheard = yield* answersUntagged;

      yield* changes.pipe(
        Stream.drop(1),
        Stream.runForEach(() => send({ type: "connections-changed" })),
        Effect.forkScoped,
      );

      return {
        take: (username, update) =>
          take(username, update, overheard).pipe(Effect.orDie, Effect.provide(context)),
        knowOwner: (account, name) =>
          knowOwner(account, name).pipe(Effect.orDie, Effect.provide(context)),
        connected: (username) =>
          telegramConnected(username).pipe(Effect.orDie, Effect.provide(context)),
        words: Effect.provide(ownersWords, context),
      };
    }),
  );
}
