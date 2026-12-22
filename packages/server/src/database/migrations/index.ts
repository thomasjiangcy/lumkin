import type { Migration } from "#database/migrator.ts";
import { schema } from "./0001-schema.ts";
import { firstRows } from "./0002-first-rows.ts";
import { projections } from "./0003-projections.ts";
import { machines } from "./0004-machines.ts";
import { automationsAndCalendar } from "./0005-automations-and-calendar.ts";
import { signInsLeave } from "./0006-sign-ins-leave.ts";
import { idsAndOrder } from "./0007-ids-and-order.ts";

export const migrations: ReadonlyArray<Migration> = [
  schema,
  firstRows,
  projections,
  machines,
  automationsAndCalendar,
  signInsLeave,
  idsAndOrder,
];
