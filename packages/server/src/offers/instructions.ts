import { jsonLines } from "#prompt/json-lines.ts";
import type { Sections } from "#prompt/sections.ts";
import { untagged } from "#prompt/tag.ts";
import { aboutOffers } from "./offer.ts";
import type { Offerable } from "./offerable.ts";

const whenToOffer = `Below is what you could do for them. Bring one of these up at two moments only:

- When they've just done by hand, keep asking you for, or are annoyed by exactly what it would take care of. Something done once is not a habit.
- When what they've just written fits its "once_when", because it would be a better way to do this than what you'd do otherwise. Once is enough then.

Offer it in one short question: what you noticed, and what you'd do. If a yes would let you finish what they've just asked for, offer to do that now, not next time. Where there's an "also", put that in the question too, because it's a good reason to say yes. Do what they asked first and end your reply with the question. But if a yes would change where or how you do the work itself, ask before you start on it. When they say yes, carry on from what they've already told you.

Otherwise don't mention any of it. Most replies have no offer. If they ask for one of these themselves, just do it.

Don't offer anything when they're in a hurry, or when they're going through something serious. Never offer again what they've turned down, what you've offered in the last two weeks, or anything like what's in "offered_for". What has "used" they already know, so offer it only for something new, and never when what they have already covers it. The accounts in "connected" are connected already, so never offer to connect those. If it isn't clear which account you mean, name it.

Say what you'd do for them, never the name of a feature or a service.`;

const whenToHold = `Below is what you could do for them that they don't use yet. They may keep doing something by hand, or keep asking you for it, when one of these would take it off their hands. If they've done the same thing at least three times in the last 30 days, in any of their chats, you can offer that in one or two sentences: what you noticed, and what you'd do. Something done once or twice is not a habit, and neither is something that comes back once a year. Leave what your usual answer already takes care of, like converting a measurement or a sum on its own.

An offer can always wait, so hold it with thread__hold_message, and fill in its "offer". Pick a quiet moment, together with anything else that can wait. Never look for a reason to make one: usually there is none. Never offer again what they've turned down, or what you've offered in the last two weeks, in any chat, or anything like what's in "offered_for".

Say what you'd do for them, never the name of a feature or a service.`;

const name = "What else you could do for them";

const allowIt = "They allow it on a card, in an account that's already connected";

const shown = (each: Offerable) => {
  const about = aboutOffers[each.offer];
  const { accounts = [] } = each;
  const another = each.used && accounts.length > 0 ? about.withAnotherAccount : undefined;

  return {
    you_could: another?.youCould ?? about.youCould,
    also: another === undefined ? about.also : undefined,
    to_start: !each.used && accounts.length > 0 ? allowIt : about.toStart,
    once_when: another?.onceWhen ?? about.onceWhen,
    connected: accounts.length === 0 ? undefined : accounts,
    offered_for: each.offeredFor.length === 0 ? undefined : each.offeredFor,
  };
};

const inReply = (each: Offerable) => ({ ...shown(each), used: each.used || undefined });

const inLook = (each: Offerable) => ({
  offer: each.offer,
  ...shown(each),
  once_when: undefined,
});

export const offersSection = (offerable: ReadonlyArray<Offerable>): Sections =>
  offerable.length === 0
    ? []
    : [{ name, text: `${whenToOffer}\n\n${jsonLines(offerable.map(inReply))}` }];

export const offersPart = (offerable: ReadonlyArray<Offerable>) =>
  offerable.length === 0
    ? []
    : [`# ${name}\n\n${whenToHold}\n\n${untagged(jsonLines(offerable.map(inLook)))}`];

export const aboutHeldOffers = `You checked those with "offer" true when you held them: they do it often, they don't use what you're offering, and they can say yes to it. So include them as you held them, unless they've set it up or turned it down since.`;
