import type { Migration } from "#database/migrator.ts";

export const cardsShowNotes: Migration = {
  name: "0036_cards_show_notes",
  statements: [
    `update held_actions set action = json_set(action, '$.record', null),
      state = case state when 'asked' then 'waiting' else state end
      where action ->> 'kind' = 'share' and action ->> '$.record.kind' = 'note'
        and answer is null`,
  ],
};
