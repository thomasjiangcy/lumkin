import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type { Answer, Ask, Start } from "#video/program.ts";
import { answerTo } from "./program.ts";

it.live("brings what it takes pictures of videos with", () =>
  Effect.gen(function* () {
    const said = yield* answerTo<Answer>(
      "watch",
      { size: 1000 } satisfies Start,
      { do: "watch", start: 0, pictures: 1, longestSide: 100 } satisfies Ask,
    );

    expect(said).toEqual({ type: "read", from: 0, size: 1000 });
  }),
);
