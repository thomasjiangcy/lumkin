import { Case } from "@effect/ui/testing";

import { InfoPage } from "./info-page.ts";

export const InfoPageCases = Case.make(InfoPage, {
  about: { props: { page: "about" } },
  privacy: { props: { page: "privacy" } },
});
