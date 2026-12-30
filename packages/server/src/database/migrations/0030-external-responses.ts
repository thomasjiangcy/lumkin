import type { Migration } from "#database/migrator.ts";

export const externalResponses: Migration = {
  name: "0030_external_responses",
  statements: [
    `create table external_responses (
      seq integer not null references external_messages (seq),
      person_id text not null references people (id),
      response text not null,
      responded_at integer not null,
      primary key (seq, person_id)
    ) strict`,
    "create index external_responses_by_person on external_responses (person_id)",
  ],
};
