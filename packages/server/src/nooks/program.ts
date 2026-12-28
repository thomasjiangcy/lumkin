import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { Effect } from "effect";

import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { type Call, call, describe, recover } from "./calling.ts";
import { compare, copy } from "./copying.ts";
import { type Migrations, ranMigrations } from "./data.ts";
import { migrate } from "./migrating.ts";
import { Refused } from "./refused.ts";
import { readStatements } from "./statements.ts";

export type Start = { readonly file: string };

export type Ask =
  | { readonly type: "call"; readonly call: Call }
  | { readonly type: "copy"; readonly from: string; readonly to: string }
  | { readonly type: "compare"; readonly earlier: string }
  | { readonly type: "ran-migrations" }
  | { readonly type: "migrate"; readonly migrations: Migrations }
  | { readonly type: "read-statements"; readonly code: string; readonly page: string }
  | { readonly type: "describe"; readonly program: string };

export type Answer =
  | { readonly type: "returned"; readonly json: string }
  | { readonly type: "refused"; readonly message: string; readonly field: string | undefined };

const mostMemory = 384_000_000;

const answerTo = async (file: string, ask: Ask) => {
  switch (ask.type) {
    case "call":
      return call(file, ask.call);
    case "copy":
      return JSON.stringify(await copy(ask.from, ask.to));
    case "compare":
      return JSON.stringify(compare(ask.earlier, file));
    case "ran-migrations":
      return JSON.stringify(ranMigrations(file));
    case "migrate":
      return JSON.stringify(migrate(file, ask.migrations) ?? null);
    case "read-statements":
      return JSON.stringify(readStatements(file, ask.code, ask.page));
    case "describe":
      return JSON.stringify(await describe(ask.program));
  }
};

const answering = (work: () => Promise<string>) =>
  Effect.promise(async (): Promise<Answer> => {
    try {
      return { type: "returned", json: await work() };
    } catch (error) {
      if (error instanceof Refused) {
        return { type: "refused", message: error.message, field: error.field };
      }
      throw error;
    }
  });

export const answer = answerParent<Start, Ask, Answer>(async ({ file }) => {
  await killWhenOverOrAlone(mostMemory);
  recover(file);
  setFlagsFromString("--expose-gc");
  const collectGarbage: () => void = runInNewContext("gc");

  return (ask) =>
    answering(async () => {
      collectGarbage();

      return answerTo(file, ask);
    });
});
