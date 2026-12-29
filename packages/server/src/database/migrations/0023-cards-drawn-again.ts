import type { Migration } from "#database/migrator.ts";

export const cardsDrawnAgain: Migration = {
  name: "0023_cards_drawn_again",
  statements: [
    `update external_messages set payload = null
     where direction = 'out' and payload is not null
       and event_id in (select id from events where type = 'tool-started')`,
  ],
};
