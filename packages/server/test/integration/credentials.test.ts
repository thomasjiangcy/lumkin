import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Context, Effect, Layer, Redacted, Schema, SubscriptionRef } from "effect";
import { SqlClient } from "effect/sql";

import { CredentialValue } from "@lumkin/api/credentials.ts";
import { Address, Credentials, Variable } from "#credentials/credentials.ts";
import { EgressRules, envFrom, makeEgressRules } from "#egress/rules.ts";
import { Member } from "#member/member.ts";
import { egressTo, openedAt, serviceAnswering } from "./egress.ts";
import { NewDatabase } from "./new-database.ts";

const host = "api.example.com";
const other = "other.example.com";
const planner = {
  group: null,
  variable: "PLANNER_TOKEN",
  name: "Planner token",
  addresses: [host],
} as const;
const placeholder = "lumkin-PLANNER_TOKEN-placeholder";
const bearer = { authorization: `Bearer ${placeholder}` };
const basic = (text: string) => `Basic ${Buffer.from(text, "latin1").toString("base64")}`;

const toService = Layer.unwrap(
  Effect.map(
    serviceAnswering(({ headers }, response) => {
      response.end(JSON.stringify(headers));
    }),
    egressTo,
  ),
);

const sending = Effect.fnUntraced(function* (...at: ReadonlyArray<string>) {
  const { send, pointsTo } = yield* openedAt(join((yield* Member).folder, ...at));
  const got = (headers: Record<string, string>, to = host) =>
    Effect.map(send({ to, headers }), ({ text }) => JSON.parse(text));

  return { send, got, pointsTo };
});

const setUp = Layer.merge(toService, Credentials.layer).pipe(Layer.provideMerge(NewDatabase));

it.live("puts the real value in wherever a header holds its placeholder", () =>
  Effect.gen(function* () {
    const { keep } = yield* Credentials;
    const { got, pointsTo } = yield* sending("workspace");

    yield* keep(planner, Redacted.make("real $& token"));
    yield* pointsTo(host);

    expect(
      yield* got({
        ...bearer,
        "x-api-key": placeholder,
        "x-other": "lumkin-OTHER_TOKEN-placeholder",
      }),
    ).toMatchObject({
      authorization: "Bearer real $& token",
      "x-api-key": "real $& token",
      "x-other": "lumkin-OTHER_TOKEN-placeholder",
    });
    expect((yield* got({ authorization: basic(`me:${placeholder}`) })).authorization).toBe(
      basic("me:real $& token"),
    );
    expect((yield* got({ authorization: basic("me:pässword") })).authorization).toBe(
      basic("me:pässword"),
    );
  }).pipe(Effect.scoped, Effect.provide(setUp)),
);

it.live("sends it only to its addresses, and only from the chat it was given for", () =>
  Effect.gen(function* () {
    const { keep, list, remove } = yield* Credentials;
    const own = yield* sending("workspace");
    const group = yield* sending("groups", "family");
    const forGroup = { ...planner, group: "family", addresses: [host, other] } as const;

    yield* keep(planner, Redacted.make("mine"));
    yield* own.pointsTo(host);
    yield* group.pointsTo();
    expect(yield* Effect.flip(own.send({ to: other, headers: bearer }))).toBeInstanceOf(Error);

    yield* keep(forGroup, Redacted.make("ours"));
    yield* group.pointsTo(host, other);
    expect((yield* own.got(bearer)).authorization).toBe("Bearer mine");
    expect((yield* group.got(bearer, other)).authorization).toBe("Bearer ours");
    expect(yield* list).toEqual([forGroup, planner]);

    yield* remove(forGroup);
    yield* group.pointsTo();
    expect((yield* own.got(bearer)).authorization).toBe("Bearer mine");
    expect(yield* list).toEqual([planner]);
  }).pipe(Effect.scoped, Effect.provide(setUp)),
);

it.live("keeps two for one address apart, and has them again after a restart", () =>
  Effect.gen(function* () {
    const first = Context.get(yield* Layer.build(Credentials.layer), Credentials);

    yield* first.keep(planner, Redacted.make("one"));
    yield* first.keep({ ...planner, variable: "PLANNER_ID" }, Redacted.make("two"));

    yield* Effect.gen(function* () {
      yield* Layer.build(Credentials.layer);
      const { got, pointsTo } = yield* sending("workspace");
      const rules = (yield* EgressRules)(join((yield* Member).folder, "workspace"));

      yield* pointsTo(host);
      expect(yield* got({ ...bearer, "x-id": "lumkin-PLANNER_ID-placeholder" })).toMatchObject({
        authorization: "Bearer one",
        "x-id": "two",
      });
      expect(envFrom(yield* SubscriptionRef.get(rules))).toEqual({
        PLANNER_ID: "lumkin-PLANNER_ID-placeholder",
        PLANNER_TOKEN: placeholder,
      });
    }).pipe(Effect.provideService(EgressRules, makeEgressRules()), Effect.provide(toService));
    expect(
      JSON.stringify(
        yield* Effect.flatMap(SqlClient.SqlClient, (sql) => sql`select * from secrets`),
      ),
    ).not.toMatch(/Planner|example/);
  }).pipe(Effect.scoped, Effect.provide(NewDatabase)),
);

const accepts = (schema: Schema.Codec<string>) => (text: string) => Schema.is(schema)(text);

it("only takes names, addresses and values that can work", () => {
  expect(["PLANNER_TOKEN", "A1", "1A", "planner", "A-B", ""].filter(accepts(Variable))).toEqual([
    "PLANNER_TOKEN",
    "A1",
  ]);
  expect(
    [
      host,
      "api.example.com/v1",
      "https://api.example.com",
      "api.example.com:8443",
      "API.example.com",
      "*.example.com",
      "localhost",
      "10.0.0.1",
      "me@example.com",
      "",
    ].filter(accepts(Address)),
  ).toEqual([host]);
  expect(Schema.decodeSync(CredentialValue)(" abc def\n")).toBe("abc def");
  expect(["one\ntwo", "clé", "  "].filter((text) => Schema.is(CredentialValue)(text))).toEqual([]);
});
