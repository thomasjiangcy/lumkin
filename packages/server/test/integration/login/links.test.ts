import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";
import { TestClock } from "effect/testing";

import { Control } from "#control/control.ts";
import { ownerMember } from "#control/member-folder.ts";
import { AlreadySetUp, hashOf, newPasskeyLink } from "#login/links.ts";
import { NewDatabase } from "../new-database.ts";

const Row = Schema.Struct({ tokenHash: Schema.String, expiresAt: Schema.Int });

const stored = Effect.gen(function* () {
  const control = yield* Control;

  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () =>
      control`select token_hash as tokenHash, expires_at as expiresAt from passkey_links`,
  })(undefined);
});

const tokenIn = (link: string) => new URL(link).hash.slice(1);

it.live("keeps only the newest link, as a hash that expires in 15 minutes", () =>
  Effect.gen(function* () {
    const publicUrl = new URL("https://lumkin.example.com");

    yield* newPasskeyLink(publicUrl);
    yield* TestClock.adjust("1 minute");

    const link = yield* newPasskeyLink(publicUrl);

    expect(yield* stored).toEqual([
      { tokenHash: hashOf(tokenIn(link)), expiresAt: 16 * 60 * 1000 },
    ]);
  }).pipe(Effect.provide([NewDatabase, TestClock.layer()])),
);

it.live("makes no link once there's an owner", () =>
  Effect.gen(function* () {
    const control = yield* Control;

    yield* control`insert into passkeys ${control.insert({
      credential_id: "a",
      member_id: yield* ownerMember,
      public_key: new Uint8Array([1]),
      counter: 0,
      transports: "[]",
      created_at: 0,
    })}`;

    const refused = yield* Effect.flip(newPasskeyLink(new URL("https://lumkin.example.com")));

    expect(refused).toBeInstanceOf(AlreadySetUp);
    expect(yield* stored).toEqual([]);
  }).pipe(Effect.provide(NewDatabase)),
);
