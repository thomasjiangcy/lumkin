import type { Held as HeldSchema, ShareAnswer } from "@lumkin/api/held.ts";
import {
  cardOf,
  canAlwaysAllow,
  cardWords,
  foldedWords,
  recordChoices,
} from "@lumkin/words/cards.ts";
import { questionWords } from "@lumkin/words/email-questions.ts";
import type { Words } from "@lumkin/words/en.ts";
import { type Language, wordsIn } from "@lumkin/words/languages.ts";
import { dateLocales } from "#words.ts";
import type { Button, Card } from "./card.ts";

type Held = typeof HeldSchema.Type;

export interface Letter {
  readonly body: ReturnType<typeof cardOf>;
  readonly short: boolean;
  readonly folded: boolean;
  readonly ending: string | { readonly title: string; readonly message: string };
  readonly buttons: Card["buttons"];
}

const settled: ReadonlySet<Held["state"]> = new Set(["done", "dropped", "replaced", "outdated"]);

export const isSettled = ({ state }: Held) => settled.has(state);

const over: ReadonlySet<Held["state"]> = new Set([...settled, "unsure"]);

export const isOver = ({ state }: Held) => over.has(state);

const endingOf = (words: Words, held: Held): Pick<Letter, "ending" | "buttons"> => {
  const { id, state, question, changedAt } = held;
  const own = cardWords(words, held.action);
  const discard: Button = { text: own.discard, press: `drop:${id}` };

  const choice = (text: string, answer: typeof ShareAnswer.Type): Button => ({
    text,
    press: `share:${id}:${answer}`,
  });
  const always =
    held.action.kind === "share" && canAlwaysAllow(held.action)
      ? [[choice(words.buttonsAlwaysAllow, "always")]]
      : [];

  switch (state) {
    case "waiting":
      return {
        ending: "",
        buttons: [[discard, { text: own.send, press: `send:${id}` }], ...always],
      };
    case "failed":
      return {
        ending: own.failed,
        buttons: [[discard, { text: own.sendAgain, press: `send:${id}` }], ...always],
      };
    case "going":
      return {
        ending: own.sending,
        buttons: held.answer === null ? [[{ text: words.buttonsUndo, press: `undo:${id}` }]] : [],
      };
    case "asked": {
      if (held.action.kind === "share") {
        const { record, calendar } = recordChoices(words, held.action);

        return {
          ending: "",
          buttons: [
            [choice(words.buttonsBack, "back"), choice(record, "record")],
            ...(calendar === null ? [] : [[choice(calendar, "calendar")]]),
          ],
        };
      }
      const {
        title = "",
        message = "",
        choices = [],
      } = question !== null && held.action.kind === "email"
        ? questionWords(words, held.action, question)
        : (question ?? {});

      return {
        ending: { title, message },
        buttons: choices.map(({ label }, index) => [
          { text: label, press: `say:${id}:${index}:${changedAt.toString(36)}` },
        ]),
      };
    }
    case "sending":
      return { ending: own.sending, buttons: [] };
    case "done":
      return {
        ending:
          held.action.kind === "share" && held.answer !== null
            ? foldedWords(words, held)
            : own.sent,
        buttons: [],
      };
    default:
      return { ending: foldedWords(words, held), buttons: [] };
  }
};

export const letterFor = (
  language: Language,
  held: Held,
  before: Held | undefined,
  showFrom: boolean,
): Letter => {
  const { state } = held;
  const was = state === "waiting" || state === "failed" ? (before?.action ?? null) : null;
  const dates = { locale: dateLocales[language], hourCycle: "h23" } as const;

  return {
    body: cardOf(wordsIn[language], dates, held, was, showFrom),
    short: held.action.kind === "share",
    folded: isOver(held),
    ...endingOf(wordsIn[language], held),
  };
};
