import { Case } from "@effect/ui/testing";

import { OpenOutsidePage } from "./open-outside-page.ts";

export const OpenOutsidePageCases = Case.make(OpenOutsidePage, {
  "in-telegram": { props: { url: "https://lumkin.example/nooks/7", opens: "nook" } },
  "someone-elses-in-a-group": {
    props: { url: "https://lumkin.example/nooks/7", opens: "members-nook" },
  },
  "no-nook": { props: { url: "https://lumkin.example/nooks", opens: "all-nooks" } },
});
