import { Effect, Option, Scope } from "effect";

import { disconnect } from "#connections/disconnect.ts";
import { isOperator } from "#control/members.ts";
import { deleteOldFiles } from "#files/status.ts";
import { answer, approve, drop, openHeld, undo } from "#held/actions.ts";
import { confirmSignIn } from "#login/new-sign-ins.ts";
import { endSignIn } from "#login/sessions.ts";
import { Member } from "#member/member.ts";
import { answerRelease } from "#releases/operator.ts";
import { allowShare } from "#sharing/allow.ts";
import { decline, switchModel } from "#thread/answers.ts";
import { askById } from "#thread/asks.ts";
import { cancelLocal, chooseLocal } from "#transcription/local/choosing.ts";
import { Updates } from "#updates.ts";
import { ownersWords } from "#words.ts";
import { pressedOnAsk, pressedOnLetter, pressedOnRelease, pressedOnSignIn } from "./buttons.ts";

const answerSignIn = Effect.fn("external.answerSignIn")(function* (id: string, mine: boolean) {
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

const pressLetter = Effect.fn("external.pressLetter")(function* (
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
        : { text: (yield* ownersWords).channelTooLateToUndo };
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

export const press = Effect.fn("external.press")(function* (button: string | undefined) {
  const signIn = pressedOnSignIn(button);

  if (signIn !== null) {
    yield* answerSignIn(signIn.id, signIn.mine);
    return {};
  }
  const release = pressedOnRelease(button);

  if (release !== null) {
    yield* answerRelease(release.version, release.answer);
    return {};
  }
  const letter = pressedOnLetter(button);

  if (letter !== null) {
    return yield* pressLetter(letter);
  }
  const pressed = pressedOnAsk(button);

  if (pressed === null) {
    return {};
  }
  const found = yield* askById(pressed.askId);

  if (Option.isNone(found)) {
    return {};
  }
  const { thread, ask } = found.value;

  switch (pressed.answer) {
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
    case "allow":
      yield* allowShare(thread, ask.toolCallId);
      return {};
    case "disconnect":
      return yield* disconnect(thread, ask.toolCallId).pipe(
        Effect.as({}),
        Effect.catchTag("Unreachable", () =>
          Effect.map(ownersWords, (words) => ({ text: words.channelStillConnected })),
        ),
      );
  }
});
