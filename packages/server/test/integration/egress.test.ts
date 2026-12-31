import { createHash, randomBytes } from "node:crypto";
import { request as ask } from "node:https";
import { createServer } from "node:net";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Stream, SubscriptionRef } from "effect";

import { Egress } from "#egress/egress.ts";
import { answerWith, EgressRules, type Handler, type Rule } from "#egress/rules.ts";
import { egressTo, serviceAnswering, signing } from "./egress.ts";

const host = "api.example.com";
const signed: Rule = { hosts: [host], handlers: [signing] };

type Asked = {
  readonly to?: string;
  readonly path?: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: Uint8Array;
};

type Answer = {
  readonly status: number | undefined;
  readonly headers: Readonly<Record<string, unknown>>;
  readonly text: string;
};

const large = "x".repeat(5_000_000);

const service = serviceAnswering((request, response) => {
  if (request.url === "/moved") {
    response.writeHead(302, { location: "https://elsewhere.example/" }).end();
  } else if (request.url === "/large") {
    response.end(large);
  } else {
    const hash = createHash("sha256");

    request.on("data", (chunk: Buffer) => hash.update(chunk));
    request.on("end", () => {
      const { method, url, headers } = request;

      response
        .writeHead(201, { "set-cookie": ["one=1; Path=/", "two=2; HttpOnly"] })
        .end(JSON.stringify({ method, url, headers, sha256: hash.digest("hex") }));
    });
  }
});

const rulesAre = (rules: Stream.Stream<ReadonlyArray<Rule>>) =>
  Layer.succeed(EgressRules, () => rules);

const caughtWith = (...rules: ReadonlyArray<Rule>) => rulesAre(Stream.succeed(rules));

const toService = Layer.unwrap(Effect.map(service, egressTo));

const opened = Effect.gen(function* () {
  const { certificate, open } = yield* Egress;
  const { hosts, take } = yield* open("people/someone/workspace");
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => createServer(take)),
    (server) => Effect.sync(() => server.close()),
  );
  const port = yield* Effect.callback<number>((resume) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      resume(Effect.succeed(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
  const pointed = yield* SubscriptionRef.make<ReadonlyArray<string> | undefined>(undefined);

  yield* Effect.forkScoped(
    Stream.runForEach(hosts, (names) => SubscriptionRef.set(pointed, names)),
  );
  const pointsTo = (...names: ReadonlyArray<string>) =>
    SubscriptionRef.changes(pointed).pipe(
      Stream.filter((now) => now?.join() === names.join()),
      Stream.runHead,
    );

  const send = ({ to = host, path = "/", method = "GET", headers = {}, body }: Asked = {}) =>
    Effect.callback<Answer, Error>((resume) => {
      ask(
        {
          host: "127.0.0.1",
          port,
          servername: to,
          path,
          method,
          ca: certificate,
          agent: false,
          headers: { host: to, ...headers },
        },
        (response) => {
          const chunks: Array<Buffer> = [];

          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () =>
            resume(
              Effect.succeed({
                status: response.statusCode,
                headers: response.headers,
                text: Buffer.concat(chunks).toString(),
              }),
            ),
          );
        },
      )
        .on("error", (error) => resume(Effect.fail(error)))
        .end(body);
    });

  return { send, pointsTo };
});

it.live("lets a handler change a request, and brings the answer back as it came", () =>
  Effect.gen(function* () {
    const { send, pointsTo } = yield* opened;
    const body = randomBytes(3_000_000);

    yield* pointsTo(host);
    const { status, headers, text } = yield* send({
      method: "POST",
      path: "/v1/tasks?done=no&tag=a%20b",
      headers: { authorization: "Bearer placeholder", "content-type": "image/png", "x-own": "yes" },
      body,
    });

    expect({ status, cookies: headers["set-cookie"] }).toEqual({
      status: 201,
      cookies: ["one=1; Path=/", "two=2; HttpOnly"],
    });
    expect(JSON.parse(text)).toMatchObject({
      method: "POST",
      url: "/v1/tasks?done=no&tag=a%20b",
      headers: {
        authorization: "Bearer real",
        "content-type": "image/png",
        "x-own": "yes",
        "x-sent-to": host,
      },
      sha256: createHash("sha256").update(body).digest("hex"),
    });
    expect(text).not.toContain("traceparent");
    expect((yield* send({ path: "/large" })).text).toBe(large);
    expect(yield* send({ path: "/moved" })).toMatchObject({
      status: 302,
      headers: { location: "https://elsewhere.example/" },
    });
    expect(yield* send({ method: "HEAD", path: "/large" })).toMatchObject({
      status: 200,
      text: "",
    });
  }).pipe(Effect.scoped, Effect.provide(toService.pipe(Layer.provide(caughtWith(signed))))),
);

const seen: Array<string> = [];

const noting =
  (name: string): Handler =>
  (request, next) => {
    seen.push(`${name} ${request.headers["authorization"] ?? "without"}`);

    return Effect.tap(next(request), ({ status }) =>
      Effect.sync(() => seen.push(`${name} ${status}`)),
    );
  };

const onlyReading: Handler = (request, next) =>
  request.method === "GET"
    ? next(request)
    : Effect.succeed(answerWith(request, 403, "Only reading is allowed here."));

it.live("runs handlers in order, and any of them can answer instead of the service", () =>
  Effect.gen(function* () {
    const { send, pointsTo } = yield* opened;

    yield* pointsTo(host, "other.example.com");
    expect((yield* send()).status).toBe(201);
    expect(seen.splice(0)).toEqual(["first without", "last Bearer real", "last 201", "first 201"]);
    expect(yield* send({ method: "DELETE" })).toMatchObject({
      status: 403,
      text: "Only reading is allowed here.\n",
    });
    expect(seen.splice(0)).toEqual(["first without", "first 403"]);
    expect(JSON.parse((yield* send({ to: "other.example.com" })).text).headers).not.toHaveProperty(
      "authorization",
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(
      toService.pipe(
        Layer.provide(
          caughtWith(
            { hosts: [host], handlers: [noting("first"), onlyReading] },
            { hosts: [host], handlers: [signing, noting("last")] },
            { hosts: ["other.example.com"], handlers: [] },
          ),
        ),
      ),
    ),
  ),
);

it.live("only takes requests for the address they were sent to", () =>
  Effect.gen(function* () {
    const { send, pointsTo } = yield* opened;

    yield* pointsTo(host);
    expect((yield* send({ headers: { host: "elsewhere.example" } })).status).toBe(421);
    expect((yield* send({ headers: { host: `${host}:443` } })).status).toBe(201);
    expect((yield* send({ path: "https://elsewhere.example/" })).status).toBe(421);
    expect((yield* send({ method: "OPTIONS", path: "*" })).status).toBe(400);

    const { headers, url } = JSON.parse((yield* send({ path: "//elsewhere.example/a/../b" })).text);

    expect({ to: headers["x-sent-to"], url }).toEqual({ to: host, url: "//elsewhere.example/b" });
    expect(yield* Effect.flip(send({ to: "elsewhere.example" }))).toBeInstanceOf(Error);
  }).pipe(Effect.scoped, Effect.provide(toService.pipe(Layer.provide(caughtWith(signed))))),
);

it.live("follows its rules as they change", () =>
  Effect.gen(function* () {
    const rules = yield* SubscriptionRef.make<ReadonlyArray<Rule>>([]);

    yield* Effect.gen(function* () {
      const { send, pointsTo } = yield* opened;

      yield* pointsTo();
      expect(yield* Effect.flip(send())).toBeInstanceOf(Error);

      yield* SubscriptionRef.set(rules, [signed]);
      yield* pointsTo(host);
      expect((yield* send()).status).toBe(201);

      yield* SubscriptionRef.set(rules, []);
      yield* pointsTo();
      expect(yield* Effect.flip(send())).toBeInstanceOf(Error);
    }).pipe(
      Effect.scoped,
      Effect.provide(toService.pipe(Layer.provide(rulesAre(SubscriptionRef.changes(rules))))),
    );
  }),
);

it.live("never reaches this server or its own network, and says so", () =>
  Effect.gen(function* () {
    const { send, pointsTo } = yield* opened;

    yield* pointsTo("localhost");
    const { status, text } = yield* send({ to: "localhost" });

    expect(status).toBe(502);
    expect(text).toMatch(/^Couldn't reach localhost: .*is not allowed/);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Egress.layer.pipe(Layer.provide(caughtWith({ hosts: ["localhost"], handlers: [signing] }))),
    ),
  ),
);
