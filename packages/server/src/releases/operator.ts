import { Effect, Option } from "effect";

import { isOperator } from "#control/members.ts";
import { readSettings } from "#settings.ts";
import { ReleaseNotices } from "./notices.ts";

export const operatorsNotice = Effect.gen(function* () {
  const { current } = yield* ReleaseNotices;
  const { "releases.notify": wanted } = yield* readSettings();

  if (!(yield* isOperator)) {
    return Option.none();
  }
  const notice = yield* current;

  return wanted ? notice : Option.filter(notice, ({ step }) => step === "updating");
});

export const answerRelease = Effect.fn("releases.answer")(function* (
  version: string,
  answer: "update" | "skip",
) {
  const notices = yield* ReleaseNotices;

  return (yield* isOperator) && (yield* notices[answer](version));
});
