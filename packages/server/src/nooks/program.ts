import { Effect } from "effect";

import { answerParent } from "#programs.ts";
import { killWhenOver } from "#query/sqlite-memory-workaround.ts";
import { type Call, call, recover, Refused } from "./calling.ts";

export type Start = { readonly file: string };

export type Ask = { readonly type: "call"; readonly call: Call };

export type Answer =
  | { readonly type: "returned"; readonly json: string }
  | { readonly type: "refused"; readonly message: string };

const mostMemory = 384_000_000;

const answering = (work: () => Promise<string>) =>
  Effect.promise(async (): Promise<Answer> => {
    try {
      return { type: "returned", json: await work() };
    } catch (error) {
      if (error instanceof Refused) {
        return { type: "refused", message: error.message };
      }
      throw error;
    }
  });

export const answer = answerParent<Start, Ask, Answer>(async ({ file }) => {
  await killWhenOver(mostMemory);
  recover(file);

  return ({ call: asked }) => answering(() => call(file, asked));
});
