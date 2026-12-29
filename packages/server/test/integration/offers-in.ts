import { youCould } from "#offers/offer.ts";
import type { Told } from "#prompt/told.ts";

const offerIn = (line: string): ReadonlyArray<readonly [string, ReadonlyArray<string>]> => {
  if (!line.startsWith("{")) {
    return [];
  }
  const { you_could: what, offered_for: offeredFor = [] } = JSON.parse(line);
  const offer = Object.entries(youCould).find(([, text]) => text === what)?.[0] ?? what;

  return [[offer, offeredFor]];
};

export const offersIn = (told: ReadonlyArray<Told>) => {
  const section = told
    .at(-1)
    ?.sections.find(({ name }) => name === "What else you could do for them");

  return Object.fromEntries((section?.text ?? "").split("\n").flatMap(offerIn));
};
