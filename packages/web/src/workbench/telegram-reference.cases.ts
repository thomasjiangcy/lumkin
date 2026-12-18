import { Case } from "@effect/ui/testing";

import { TelegramReference } from "./telegram-reference.ts";

export const TelegramReferenceCases = Case.make(TelegramReference, {
  page: { model: { workspace: false } },
});
