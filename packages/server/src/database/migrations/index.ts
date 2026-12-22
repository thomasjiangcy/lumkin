import type { Migration } from "#database/migrator.ts";
import { schema } from "./0001-schema.ts";
import { firstRows } from "./0002-first-rows.ts";
import { projections } from "./0003-projections.ts";
import { machines } from "./0004-machines.ts";
import { automationMessages } from "./0005-automation-messages.ts";
import { automationFailures } from "./0006-automation-failures.ts";

export const migrations: ReadonlyArray<Migration> = [
  schema,
  firstRows,
  projections,
  machines,
  automationMessages,
  automationFailures,
];
