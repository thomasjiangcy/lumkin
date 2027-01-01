import { Case } from "@effect/ui/testing";

import { MacPage } from "./mac-page.ts";

const props = { origin: "https://lumkin.example.com" };

export const MacPageCases = Case.make(MacPage, {
  offer: { props },
  downloaded: { props, model: { downloaded: true } },
});
