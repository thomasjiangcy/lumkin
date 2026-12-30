import { Schema } from "effect";

import { ShareAnswer } from "@lumkin/api/held.ts";

export const pressedOnSignIn = (button: string | undefined) => {
  const [, answer, id] = /^(out|mine):(.+)$/.exec(button ?? "") ?? [];

  return id === undefined ? null : { mine: answer === "mine", id };
};

const answers = {
  no: "decline",
  switch: "switch",
  allow: "allow",
  disconnect: "disconnect",
  download: "download",
  stop: "stop",
  clear: "deleteOldFiles",
} as const;

const isAnswer = (answer: string): answer is keyof typeof answers => Object.hasOwn(answers, answer);

export const pressedOnAsk = (button: string | undefined) => {
  const [, answer, askId] = /^(\w+):(.+)$/.exec(button ?? "") ?? [];

  return answer === undefined || askId === undefined || !isAnswer(answer)
    ? null
    : { answer: answers[answer], askId };
};

export const pressedOnRelease = (button: string | undefined) => {
  const [, answer, version] = /^(update|skip):(\d+\.\d+\.\d+)$/.exec(button ?? "") ?? [];

  return version === undefined
    ? null
    : { answer: answer === "update" ? ("update" as const) : ("skip" as const), version };
};

const presses = { send: "approve", undo: "undo", drop: "discard" } as const;

const isShareAnswer = Schema.is(ShareAnswer);

const isPress = (press: string): press is keyof typeof presses => Object.hasOwn(presses, press);

export const pressedOnLetter = (button: string | undefined) => {
  const [, choiceOf, index, changedAt] = /^say:([^:]+):(\d+):(\w+)$/.exec(button ?? "") ?? [];

  if (choiceOf !== undefined) {
    return {
      press: "answer",
      id: choiceOf,
      index: Number(index),
      changedAt: Number.parseInt(changedAt ?? "", 36),
    } as const;
  }
  const [, shareOf, shared] = /^share:([^:]+):(\w+)$/.exec(button ?? "") ?? [];

  if (shareOf !== undefined) {
    return isShareAnswer(shared)
      ? ({ press: "share", id: shareOf, choice: shared } as const)
      : null;
  }
  const [, press, id] = /^(\w+):(.+)$/.exec(button ?? "") ?? [];

  return press === undefined || id === undefined || !isPress(press)
    ? null
    : { press: presses[press], id };
};
