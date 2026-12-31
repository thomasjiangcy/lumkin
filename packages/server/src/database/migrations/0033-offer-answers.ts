import type { Migration } from "#database/migrator.ts";

export const offerAnswers: Migration = {
  name: "0033_offer_answers",
  statements: ["alter table offers add column answer text check (answer in ('yes', 'no'))"],
};
