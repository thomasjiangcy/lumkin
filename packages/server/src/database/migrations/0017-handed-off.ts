import type { Migration } from "#database/migrator.ts";

export const handedOff: Migration = {
  name: "0017_handed_off",
  statements: [
    // Lumkin handed its message to it to answer: it reads main up to the message alone, and runs
    // without the owner writing in it.
    "alter table threads add column handed_off integer not null default 0 check (handed_off in (0, 1))",
  ],
};
