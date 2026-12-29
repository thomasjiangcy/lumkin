import { Case } from "@effect/ui/testing";

import { OpenOutsidePage } from "./open-outside-page.ts";

export const OpenOutsidePageCases = Case.make(OpenOutsidePage, {
  "in-telegram": { props: { url: "https://lumkin.example/nooks/7", opens: "nook" } },
  "someone-elses-in-a-group": {
    props: { url: "https://lumkin.example/nooks/7", opens: "groups-nook" },
  },
  "guest-in-a-browser": {
    props: { url: "https://lumkin.example/nooks/7", opens: "nook-in-app" },
  },
  "no-nook": { props: { url: "https://lumkin.example/nooks", opens: "all-nooks" } },
});
