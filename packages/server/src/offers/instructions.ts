import { jsonLines } from "#prompt/json-lines.ts";
import type { Sections } from "#prompt/sections.ts";
import { type Offer, youCould } from "./offer.ts";
import type { Unused } from "./unused.ts";

const onACard = "They follow the steps on a card you show them";
const withAYes = "Nothing, only a yes";

const toStart: Record<Offer, string> = {
  email: onACard,
  calendar: onACard,
  phone: onACard,
  schedule: withAYes,
  nook: withAYes,
  ambient_mode: withAYes,
};

const whenToOffer = `Below is what you could do for them that they don't use yet. When they've just done by hand, keep asking you for, or are annoyed by exactly what one of these would take care of, end your reply with one short question offering it: what you noticed, and what you'd do. Otherwise don't mention any of it. Most replies have no offer.

Something done once is not a habit. Don't offer anything when they're in a hurry, or when they're going through something serious. Never offer again what they've turned down or left unanswered, or anything like what's in "offered_for".

Say what you'd do for them, never the name of a feature or a service.`;

export const offersSection = (unused: ReadonlyArray<Unused>): Sections =>
  unused.length === 0
    ? []
    : [
        {
          name: "What else you could do for them",
          text: `${whenToOffer}\n\n${jsonLines(
            unused.map(({ offer, offeredFor }) => ({
              you_could: youCould[offer],
              to_start: toStart[offer],
              offered_for: offeredFor.length === 0 ? undefined : offeredFor,
            })),
          )}`,
        },
      ];
