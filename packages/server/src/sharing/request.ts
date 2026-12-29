import type { HeldState } from "@lumkin/api/held.ts";
import { jsonLines, minute, weekday } from "#prompt/json-lines.ts";
import { untagged } from "#prompt/tag.ts";
import type { sharesWith } from "#held/actions.ts";
import type { Effect } from "effect";

type Share = Effect.Success<ReturnType<typeof sharesWith>>[number];

export const jobForAGroup = `Find out whether something of the owner's would help this group with what it's talking about now. If so, show the owner one card with the words to share. They alone see it, and they decide whether the group gets those words. If not, do nothing.

The card's words are one plain fact about the owner, said by you, like “Ana is busy on Friday evening.” They aren't your reply to the group: no answer, advice, plan or request in them, and never “I” or “we” for the owner. Once the owner allows them, you'll get the words back in the group and can reply there with them.

Show a card when it would answer what someone asked, or change a plan or an answer in the chat. Every card interrupts them, so show none for things that are only related, that the group already has, or that you can find out there without them.

Some private things are private from the very people in this group: a surprise for them, an opinion of them, or something the owner hasn't told anyone. Never offer those, or hint at them. If a plan in the chat clashes with one, tell the owner in a message instead.`;

const outcomes: Partial<Record<typeof HeldState.Type, string>> = {
  waiting: "waiting for their answer",
  asked: "waiting for their answer",
  failed: "waiting for their answer",
  going: "shared",
  sending: "shared",
  done: "shared",
  dropped: "they said no",
  outdated: "not shared, because it went out of date",
};

const opening = (now: number, zone: string) =>
  `It's ${weekday(now, zone)} ${minute(now, zone)} in ${zone}.`;

const called = (name: string | null) => (name === null ? "a group chat" : `the group ${name}`);

export const privateLookRequest = ({
  now,
  zone,
  owner,
  group,
  instructions,
  shares,
  changed,
}: {
  readonly now: number;
  readonly zone: string;
  readonly owner: string | null;
  readonly group: string | null;
  readonly instructions: string;
  readonly shares: ReadonlyArray<Share>;
  readonly changed: ReadonlyArray<Share>;
}) => {
  const cards = shares.flatMap(({ state, action }) => {
    const outcome = outcomes[state];

    return outcome === undefined
      ? []
      : [
          {
            words: action.words,
            from: action.from.map(({ kind, id }) => `${kind} ${id}`),
            outcome,
          },
        ];
  });

  return [
    `${opening(now, zone)} You've just replied in ${called(group)}.${owner === null ? "" : ` The owner is called ${owner} there.`}`,
    instructions,
    ...(changed.length === 0
      ? []
      : [
          `# What went out of date\n\nThe owner allowed these words, but what they came from has changed or is gone, so nothing was shared. Look it up again. If it would still help the group, show a card with the right words.\n\n${untagged(jsonLines(changed.map(({ action }) => ({ words: action.words }))))}`,
        ]),
    ...(cards.length === 0
      ? []
      : [
          `# Cards for this group so far\n\nShow no card about something that's waiting for their answer, or that they said no to.\n\n${untagged(jsonLines(cards))}`,
        ]),
  ].join("\n\n");
};

interface Always {
  readonly from: Share["action"]["from"];
  readonly answer: string;
}

const alsoAllowed = ({ from, answer }: Always) => {
  const [source] = from;

  if (answer === "calendar") {
    return "The owner also lets this group see the calendar that's on. You find what's on it with calendar__list_events, now and later.";
  }
  return source?.kind === "event"
    ? `The owner also lets this group see the event itself, later changes included. You find it with calendar__list_events. Its id is ${source.id}.`
    : "The owner also lets this group use the note that's from, later changes included. You find it with notes__search.";
};

export const tellRequest = ({
  now,
  zone,
  owner,
  words,
  always,
}: {
  readonly now: number;
  readonly zone: string;
  readonly owner: string | null;
  readonly words: string;
  readonly always: Always | null;
}) =>
  [
    `${opening(now, zone)} The owner${owner === null ? "" : `, ${owner},`} is letting you tell this group:`,
    untagged(words),
    `${always === null ? "This is all you know about it, and all you may say about it." : `${alsoAllowed(always)} You may tell them what it says where that helps.`} If it still helps with what the group is talking about, pass it on in one short message that fits the chat. If something you said there was wrong because of it, put that right. If the chat has moved on or it's been sorted out, don't send anything. Never say that you asked for it${always === null ? ", or that there's more to it" : ""}.`,
  ].join("\n\n");
