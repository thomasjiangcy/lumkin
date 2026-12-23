import { Case } from "@effect/ui/testing";

import { ExpiredPage } from "./expired-page.ts";

export const ExpiredPageCases = Case.make(ExpiredPage, { expired: { props: {} } });
