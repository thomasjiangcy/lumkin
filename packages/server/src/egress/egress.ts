import type { IncomingMessage } from "node:http";
import { createServer } from "node:https";
import type { Socket } from "node:net";
import { TLSSocket } from "node:tls";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import {
  Context,
  DateTime,
  Effect,
  Layer,
  Predicate,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import {
  Headers,
  HttpBody,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpMethod,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { publicWeb } from "#public-web.ts";
import { makeAuthority } from "./certificates.ts";
import { EgressRules, hostsIn, type Rule, through } from "./rules.ts";

const betweenTwo = [
  "connection",
  "expect",
  "host",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

const refuse = (status: number, message: string) =>
  HttpServerResponse.text(`${message}\n`, { status });

const hostCaught = ({ socket }: Pick<IncomingMessage, "socket">) =>
  socket instanceof TLSSocket && typeof socket.servername === "string"
    ? socket.servername.toLowerCase()
    : undefined;

const isFor = (host: string, header: string | undefined) =>
  [host, `${host}:443`].includes(header?.toLowerCase() ?? "");

const bodyOf = ({ headers, stream }: HttpServerRequest.HttpServerRequest) => {
  const length = headers["content-length"];

  return length === undefined && headers["transfer-encoding"] === undefined
    ? HttpBody.empty
    : HttpBody.stream(
        stream,
        headers["content-type"],
        length === undefined ? undefined : Number(length),
      );
};

const onward = (host: string, request: HttpServerRequest.HttpServerRequest) => {
  const { method } = request;
  const url = request.url.startsWith("/") ? URL.parse(`https://${host}${request.url}`) : null;

  return url === null || !HttpMethod.isHttpMethod(method)
    ? undefined
    : HttpClientRequest.make(method)(url.href).pipe(
        HttpClientRequest.setBody(bodyOf(request)),
        HttpClientRequest.setHeaders(Headers.removeMany(request.headers, betweenTwo)),
      );
};

const whyNot = ({ cause, message }: HttpClientError.HttpClientError) =>
  cause instanceof Error ? cause.message : message;

const make = Effect.gen(function* () {
  const { execute } = yield* HttpClient.HttpClient;
  const rulesFor = yield* EgressRules;
  const { certificate, contextFor } = yield* Effect.flatMap(DateTime.now, (now) =>
    Effect.promise(() => makeAuthority(now)),
  );

  const open = Effect.fn("egress.open")(function* (folder: string) {
    let rules: ReadonlyArray<Rule> = [];

    const answer = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const host = hostCaught(NodeHttpServerRequest.toIncomingMessage(request));

      if (host === undefined || !isFor(host, request.headers["host"])) {
        return refuse(421, "This request is for another address than the one it was sent to.");
      }
      const sending = onward(host, request);

      if (sending === undefined) {
        return refuse(400, "Lumkin can't pass on this kind of request.");
      }

      return yield* through(
        rules,
        host,
        execute,
      )(sending).pipe(
        Effect.map(HttpServerResponse.fromClientResponse),
        Effect.catchTag("HttpClientError", (error) =>
          Effect.succeed(refuse(502, `Couldn't reach ${host}: ${whyNot(error)}`)),
        ),
      );
    }).pipe(
      Effect.provideService(HttpClient.TracerDisabledWhen, Predicate.isObject),
      Effect.interruptible,
    );
    const handler = yield* NodeHttpServer.makeHandler(answer, { scope: yield* Effect.scope });
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        createServer(
          {
            requestTimeout: 0,
            SNICallback: (name, done) => {
              const host = name.toLowerCase();

              if (hostsIn(rules).includes(host)) {
                contextFor(host).then((context) => done(null, context), done);
              } else {
                done(new Error(`${host} isn't caught.`));
              }
            },
          },
          handler,
        ),
      ),
      (server) => Effect.sync(() => server.closeAllConnections()),
    );

    return {
      hosts: SubscriptionRef.changes(rulesFor(folder)).pipe(
        Stream.map((next) => {
          rules = next;

          return hostsIn(next);
        }),
      ),
      take: (connection: Socket) => {
        server.emit("connection", connection);
      },
    };
  });

  return { certificate, open };
});

export type Opened = {
  readonly hosts: Stream.Stream<ReadonlyArray<string>>;
  readonly take: (connection: Socket) => void;
};

export class Egress extends Context.Service<
  Egress,
  {
    readonly certificate: string;
    readonly open: (folder: string) => Effect.Effect<Opened, never, Scope.Scope>;
  }
>()("lumkin/egress/Egress") {
  static readonly layerOver = Layer.effect(Egress, make);

  static readonly layer = Egress.layerOver.pipe(Layer.provide(publicWeb));
}
