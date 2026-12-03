import { Case } from "@effect/ui/testing";

import { BrandPage } from "./brand-page.ts";

// At /__workbench/BrandPage/board while `pnpm workbench` runs.
export const BrandPageCases = Case.make(BrandPage, { board: {} });
