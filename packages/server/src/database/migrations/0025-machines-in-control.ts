import { Array, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { Control } from "#control/control.ts";
import type { Migration } from "#database/migrator.ts";
import { Member } from "#member/member.ts";

export const machinesInControl: Migration<Control | Member> = {
  name: "0025_machines_in_control",
  copyFirst: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const control = yield* Control;
    const { id } = yield* Member;
    const machines = yield* sql`select *, ${id} as member_id from machines`;

    if (Array.isReadonlyArrayNonEmpty(machines)) {
      yield* control`
        insert into machines ${control.insert(machines)} on conflict (public_key) do nothing
      `;
    }
  }),
  statements: ["drop table machines"],
};
