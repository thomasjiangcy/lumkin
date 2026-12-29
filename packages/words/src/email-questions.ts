import type { EmailToSend, HeldQuestion } from "@lumkin/api/held.ts";

import type { Words } from "./en.ts";

type Email = typeof EmailToSend.Type;
type Question = typeof HeldQuestion.Type;

export const questionWords = (
  words: Words,
  { to, cc, bcc }: Email,
  question: Question,
): Question => {
  const isOnePerson = to.length + cc.length + bcc.length === 1;
  const labels = new Map([
    ["ALLOW_ONCE", words.buttonsAllowOnce],
    [
      "ALLOW_AUDIENCE_ALWAYS",
      isOnePerson ? words.buttonsAlwaysAllowPerson : words.buttonsAlwaysAllowPeople,
    ],
    ["ALLOW_TOOL_ALWAYS", words.buttonsAlwaysAllowAnyone],
    ["DENY_ONCE", words.buttonsDontAllow],
  ]);
  const choices = question.choices.flatMap(({ value }) => {
    const label = labels.get(value);

    return label === undefined ? [] : [{ value, label }];
  });

  return choices.length === question.choices.length
    ? { title: words.emailGmailAsks, message: "", choices }
    : question;
};
