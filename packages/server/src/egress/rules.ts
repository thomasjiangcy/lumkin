import { Context, type Effect, Stream } from "effect";
import { type HttpClientError, type HttpClientRequest, HttpClientResponse } from "effect/http";

export type Send = (
  request: HttpClientRequest.HttpClientRequest,
) => Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>;

export type Handler = (
  request: HttpClientRequest.HttpClientRequest,
  next: Send,
) => ReturnType<Send>;

export type Rule = {
  readonly hosts: ReadonlyArray<string>;
  readonly handlers: ReadonlyArray<Handler>;
};

export const EgressRules = Context.Reference<
  (folder: string) => Stream.Stream<ReadonlyArray<Rule>>
>("lumkin/egress/EgressRules", { defaultValue: () => () => Stream.succeed([]) });

export const hostsIn = (rules: ReadonlyArray<Rule>) => [
  ...new Set(rules.flatMap(({ hosts }) => hosts)),
];

export const through = (rules: ReadonlyArray<Rule>, host: string, send: Send) =>
  rules
    .filter(({ hosts }) => hosts.includes(host))
    .flatMap(({ handlers }) => handlers)
    .reduceRight<Send>((next, handler) => (request) => handler(request, next), send);

export const answerWith = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  message: string,
) => HttpClientResponse.fromWeb(request, new Response(`${message}\n`, { status }));
