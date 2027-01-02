import { request } from "node:https";
import { connect, createServer } from "node:net";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, SubscriptionRef } from "effect";

import { EgressRules, type Rule } from "#egress/rules.ts";
import { catching } from "#work/catching.ts";
import { egressTo, serviceAnswering, signing } from "./egress.ts";

const host = "api.example.com";
const signed: Rule = { hosts: [host], handlers: [signing] };
const large = "x".repeat(3_000_000);

const service = serviceAnswering((asked, response) => {
  let received = 0;

  asked.on("data", (chunk: Buffer) => (received += chunk.length));
  asked.on("end", () =>
    response.end(
      asked.url === "/large"
        ? large
        : JSON.stringify({ signed: asked.headers["authorization"], received }),
    ),
  );
});

const ruledBy = (rules: ReadonlyArray<Rule>) =>
  Layer.unwrap(Effect.map(service, egressTo)).pipe(
    Layer.provide(
      Layer.effect(
        EgressRules,
        Effect.map(SubscriptionRef.make(rules), (made) => () => made),
      ),
    ),
  );

const prelude = (token: string, opening: Buffer, sixth: boolean) => {
  const sizes = Buffer.alloc(3);
  const length = Buffer.alloc(2);

  sizes.writeUInt8(sixth ? 6 : 4, 0);
  sizes.writeUInt16BE(443, 1);
  length.writeUInt16BE(opening.length);

  return Buffer.concat([
    Buffer.from("SMOLMEG2"),
    Buffer.from(token, "hex"),
    Buffer.alloc(32, 7),
    sizes,
    Buffer.alloc(sixth ? 16 : 4, 1),
    length,
    opening,
  ]);
};

const machineAt = Effect.fnUntraced(function* (
  { address, token }: { readonly address: string; readonly token: string },
  { inPieces = false, sixth = false } = {},
) {
  const said: Array<number> = [];
  const port = Number(address.split(":")[1]);
  const gateway = yield* Effect.acquireRelease(
    Effect.sync(() =>
      createServer((inside) => {
        inside.on("error", () => inside.destroy());
        inside.once("data", (opening: Buffer) => {
          inside.pause();
          const asking = connect(port, "127.0.0.1");
          const whole = prelude(token, opening, sixth);

          asking.on("error", () => inside.destroy());
          asking.setNoDelay(true);
          if (inPieces) {
            asking.write(whole.subarray(0, 50), () =>
              asking.write(whole.subarray(50, 90), () => asking.write(whole.subarray(90))),
            );
          } else {
            asking.write(whole);
          }
          asking.once("data", (answer: Buffer) => {
            said.push(answer[0] ?? -1);
            if (answer[0] !== 2) {
              inside.destroy();
              return;
            }
            inside.write(answer.subarray(1));
            inside.pipe(asking);
            asking.pipe(inside);
          });
        });
      }),
    ),
    (server) => Effect.sync(() => server.close()),
  );

  yield* Effect.callback<void>((resume) => {
    gateway.listen(0, "127.0.0.1", () => resume(Effect.void));
  });
  const at = gateway.address();

  return { said, port: typeof at === "object" && at !== null ? at.port : 0 };
});

const ask = (
  port: number,
  ca: string,
  { to = host, path = "/", body }: { to?: string; path?: string; body?: Buffer } = {},
) =>
  Effect.callback<string, Error>((resume) => {
    request(
      {
        host: "127.0.0.1",
        port,
        servername: to,
        ca,
        agent: false,
        path,
        method: body === undefined ? "GET" : "POST",
        headers: { host: to },
      },
      (response) => {
        const chunks: Array<Buffer> = [];

        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => resume(Effect.succeed(Buffer.concat(chunks).toString())));
      },
    )
      .on("error", (error) => resume(Effect.fail(error)))
      .end(body);
  });

const folder = "people/someone/work/one";

it.live("takes a machine's connections to the hosts in its rules, and only those", () =>
  Effect.gen(function* () {
    const caught = yield* catching(folder);
    const { said, port } = yield* machineAt(caught);
    const { certificate } = caught;

    expect(JSON.parse(yield* ask(port, certificate))).toEqual({
      signed: "Bearer real",
      received: 0,
    });
    expect(
      JSON.parse(yield* ask(port, certificate, { body: Buffer.alloc(2_000_000, 1) })),
    ).toMatchObject({ received: 2_000_000 });
    expect(yield* ask(port, certificate, { path: "/large" })).toBe(large);
    yield* Effect.flip(ask(port, certificate, { to: "elsewhere.example" }));
    expect(said).toEqual([2, 2, 2, 0]);
  }).pipe(Effect.scoped, Effect.provide(ruledBy([signed]))),
);

it.live("understands a question that comes in pieces, and one for an IPv6 address", () =>
  Effect.gen(function* () {
    const caught = yield* catching(folder);
    const { port } = yield* machineAt(caught, { inPieces: true });
    const other = yield* machineAt(caught, { sixth: true });

    expect(JSON.parse(yield* ask(port, caught.certificate))).toMatchObject({
      signed: "Bearer real",
    });
    expect(JSON.parse(yield* ask(other.port, caught.certificate))).toMatchObject({
      signed: "Bearer real",
    });
  }).pipe(Effect.scoped, Effect.provide(ruledBy([signed]))),
);

it.live("refuses whoever doesn't know the machine's token", () =>
  Effect.gen(function* () {
    const caught = yield* catching(folder);
    const { said, port } = yield* machineAt({ ...caught, token: "00".repeat(32) });

    yield* Effect.flip(ask(port, caught.certificate));
    expect(said).toEqual([1]);
  }).pipe(Effect.scoped, Effect.provide(ruledBy([signed]))),
);

it.live("lets everything straight out while there are no rules", () =>
  Effect.gen(function* () {
    const caught = yield* catching(folder);
    const { said, port } = yield* machineAt(caught);

    yield* Effect.flip(ask(port, caught.certificate));
    expect(said).toEqual([0]);
  }).pipe(Effect.scoped, Effect.provide(ruledBy([]))),
);
