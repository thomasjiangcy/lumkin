import type { Words } from "@lumkin/words/en.ts";
import { failureWords, type Why } from "@lumkin/words/failures.ts";

const about = (
  milliseconds: number,
  minutesIn: (many: { readonly count: number }) => string,
  hoursIn: (many: { readonly count: number }) => string,
  daysIn: (many: { readonly count: number }) => string,
) => {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000));
  const hours = Math.round(minutes / 60);

  return minutes < 90
    ? minutesIn({ count: minutes })
    : hours < 36
      ? hoursIn({ count: hours })
      : daysIn({ count: Math.round(hours / 24) });
};

export const failureWordsAt = (words: Words, why: Why | null, now: number) =>
  failureWords(words, why, {
    resets: (time) =>
      about(
        time - now,
        words.failuresResetsInMinutes,
        words.failuresResetsInHours,
        words.failuresResetsInDays,
      ),
    waits: (time) =>
      about(time - now, words.failuresWaitMinutes, words.failuresWaitHours, words.failuresWaitDays),
  });
