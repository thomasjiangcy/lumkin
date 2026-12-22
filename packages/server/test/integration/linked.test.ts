import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { Control } from "#control/control.ts";
import {
  accountOf,
  accountOwner,
  giveGroup,
  groupOwner,
  linkAccount,
  newPairingToken,
  othersLinked,
  pairingWith,
  unlinkEveryone,
} from "#control/linked.ts";
import { operatorId } from "#control/members.ts";
import { NewDatabase } from "./new-database.ts";

it.live("keeps the same account, group and link apart in two apps", () =>
  Effect.gen(function* () {
    const ana = yield* operatorId;
    const ben = "00000000-0000-4000-8000-00000000000b";
    const control = yield* Control;
    yield* control`insert into members (id, created_at) values (${ben}, 0)`;

    const { token } = yield* newPairingToken("telegram", ana);
    yield* newPairingToken("slack", ana);
    expect(yield* pairingWith("slack", token)).toEqual(Option.none());

    yield* linkAccount("slack", "7", ben);
    expect(yield* pairingWith("telegram", token)).toEqual(
      Option.some({ memberId: ana, expired: false }),
    );
    yield* linkAccount("telegram", "7", ana);
    expect(yield* pairingWith("telegram", token)).toEqual(Option.none());

    expect(yield* accountOwner("telegram", "7")).toEqual(Option.some(ana));
    expect(yield* accountOwner("slack", "7")).toEqual(Option.some(ben));
    expect(yield* accountOf("telegram", ben)).toEqual(Option.none());
    expect(yield* othersLinked("telegram", ana)).toBe(false);

    yield* giveGroup("telegram", "-1", ana);
    yield* giveGroup("slack", "-1", ben);
    expect(yield* groupOwner("telegram", "-1")).toEqual(Option.some(ana));
    expect(yield* groupOwner("slack", "-1")).toEqual(Option.some(ben));

    yield* giveGroup("telegram", "-2", ben);
    expect(yield* groupOwner("telegram", "-2")).toEqual(Option.none());

    yield* unlinkEveryone("telegram");
    expect(yield* accountOwner("telegram", "7")).toEqual(Option.none());
    expect(yield* accountOwner("slack", "7")).toEqual(Option.some(ben));
  }).pipe(Effect.provide(NewDatabase)),
);
