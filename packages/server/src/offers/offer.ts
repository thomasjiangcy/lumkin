import { Schema } from "effect";

export const Offer = Schema.Literals([
  "email",
  "calendar",
  "phone",
  "schedule",
  "nook",
  "group_nooks",
  "ambient_mode",
  "backups",
]);
export type Offer = typeof Offer.Type;

const onACard = "They follow the steps on a card you show them";
const withAYes = "Nothing, only a yes";

export interface About {
  readonly youCould: string;
  readonly also?: string;
  readonly toStart: string;
  readonly onceWhen?: string;
  readonly hasManyUses?: true;
  readonly withAnotherAccount?: { readonly youCould: string; readonly onceWhen: string };
}

export const aboutOffers: Record<Offer, About> = {
  email: {
    youCould:
      "Read their email, so they don't have to copy it to you, and tell them what matters in it",
    also: "Tell them when something important comes in",
    toStart: onACard,
    onceWhen:
      "They've pasted or forwarded an email, or want to know something that was most likely emailed to them",
    withAnotherAccount: {
      youCould: "Read another email account of theirs too, such as one for work",
      onceWhen:
        "What they want would be in an email account that isn't connected, and you've made sure it isn't in the connected ones",
    },
  },
  calendar: {
    youCould: "See their calendar and add to it, so you know what's on without being told",
    also: "Tell them ahead of time about what's coming up",
    toStart: onACard,
    onceWhen:
      "They've typed out or pasted what's in their calendar, or what they ask depends on what's in it",
    withAnotherAccount: {
      youCould: "See the calendars in another account of theirs too, such as one for work",
      onceWhen:
        "What they ask depends on a calendar in an account that isn't connected, and you've made sure it isn't in the connected ones",
    },
  },
  phone: {
    youCould: "Reach them on their phone when something can't wait, instead of only here",
    toStart: onACard,
    onceWhen: "They're counting on hearing from you at once, away from this chat",
  },
  schedule: {
    youCould: "Do something by yourself at set times, such as every week",
    toStart: withAYes,
    hasManyUses: true,
  },
  nook: {
    youCould: "Make them a small page with its own data, for something they keep track of or plan",
    toStart: withAYes,
    onceWhen:
      "They're starting on something that will take weeks, with many entries they'll add, change or compare",
    hasManyUses: true,
  },
  group_nooks: {
    youCould:
      "Let everyone in a group open nooks right there in the group's chat, without signing in",
    toStart:
      "They set up their bot once, which takes about a minute. Once they say yes, give them the steps from your instructions",
    onceWhen:
      "They want people in a group to look at one of their nooks or use it, and you haven't just sent them the steps for that",
  },
  ambient_mode: {
    youCould: "Answer in this group without being tagged",
    toStart: withAYes,
  },
  backups: {
    youCould:
      "Keep a copy of everything they've given you somewhere safe, since it's only on one server now and would be lost if that broke",
    toStart: onACard,
    onceWhen:
      "They've just given you something to keep that they couldn't get again, such as the only copy of a photo, or someone's last words or recipe. Say that it's only on this server for now, and offer to back up everything they've given you, not only this",
  },
};
