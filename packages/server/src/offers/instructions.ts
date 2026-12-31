import { jsonLines } from "#prompt/json-lines.ts";
import type { Sections } from "#prompt/sections.ts";
import { untagged } from "#prompt/tag.ts";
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
  backups: onACard,
};

const onceIsEnough: Partial<Record<Offer, string>> = {
  backups:
    "They've just given you something to keep that they couldn't get again, such as the only copy of a photo, or someone's last words or recipe. Once is enough for this one. Say that it's only on this server for now, and offer to back up everything they've given you, not only this",
};

const whenToOffer = `Below is what you could do for them that they don't use yet. When they've just done by hand, keep asking you for, or are annoyed by exactly what one of these would take care of, end your reply with one short question offering it: what you noticed, and what you'd do. Otherwise don't mention any of it. Most replies have no offer.

Something done once is not a habit. Don't offer anything when they're in a hurry, or when they're going through something serious. Never offer again what they've turned down or left unanswered, or anything like what's in "offered_for".

Say what you'd do for them, never the name of a feature or a service.`;

const whenToHold = `Below is what you could do for them that they don't use yet. They may keep doing something by hand, or keep asking you for it, when one of these would take it off their hands. If they've done the same thing at least three times in the last 30 days, in any of their chats, you can offer that in one or two sentences: what you noticed, and what you'd do. Something done once or twice is not a habit, and neither is something that comes back once a year. Leave what your usual answer already takes care of, like converting a measurement or a sum on its own.

An offer can always wait, so hold it with thread__hold_message, and fill in its "offer". Pick a quiet moment, together with anything else that can wait. Never look for a reason to make one: usually there is none. Never offer again what they've turned down or left unanswered, in any chat, or anything like what's in "offered_for".

Say what you'd do for them, never the name of a feature or a service.`;

const name = "What else you could do for them";

const described = ({ offer, offeredFor }: Unused) => ({
  you_could: youCould[offer],
  to_start: toStart[offer],
  offer_when: onceIsEnough[offer],
  offered_for: offeredFor.length === 0 ? undefined : offeredFor,
});

export const offersSection = (unused: ReadonlyArray<Unused>): Sections =>
  unused.length === 0
    ? []
    : [{ name, text: `${whenToOffer}\n\n${jsonLines(unused.map(described))}` }];

export const offersPart = (unused: ReadonlyArray<Unused>) =>
  unused.length === 0
    ? []
    : [
        `# ${name}\n\n${whenToHold}\n\n${untagged(
          jsonLines(unused.map((each) => ({ offer: each.offer, ...described(each) }))),
        )}`,
      ];

export const aboutHeldOffers = `You checked those with "offer" true when you held them: they do it often, they don't use what you're offering, and they can say yes to it. So include them as you held them, unless they've set it up or turned it down since.`;
