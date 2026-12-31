import { aboutOffers } from "#offers/offer.ts";
import type { Told } from "#prompt/told.ts";

type Shown =
  | ReadonlyArray<string>
  | {
      readonly used?: true;
      readonly connected?: ReadonlyArray<string>;
      readonly offeredFor: ReadonlyArray<string>;
    };

const offerCalled = (what: string) =>
  Object.entries(aboutOffers).find(([, { youCould, withAnotherAccount }]) =>
    [youCould, withAnotherAccount?.youCould].includes(what),
  )?.[0] ?? what;

const offerIn = (line: string): ReadonlyArray<readonly [string, Shown]> => {
  if (!line.startsWith("{")) {
    return [];
  }
  const { you_could: what, offered_for: offeredFor = [], used, connected } = JSON.parse(line);

  return [
    [
      offerCalled(what),
      used === undefined && connected === undefined
        ? offeredFor
        : { ...(used && { used }), ...(connected && { connected }), offeredFor },
    ],
  ];
};

export const offersIn = (told: ReadonlyArray<Told>) => {
  const section = told
    .at(-1)
    ?.sections.find(({ name }) => name === "What else you could do for them");

  return Object.fromEntries((section?.text ?? "").split("\n").flatMap(offerIn));
};
