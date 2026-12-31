import { resolve } from "node:path";

import { Context, Effect, SubscriptionRef } from "effect";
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
  readonly env?: Readonly<Record<string, string>>;
};

type Rules = SubscriptionRef.SubscriptionRef<ReadonlyArray<Rule>>;

export const makeEgressRules = () => {
  const made = new Map<string, Rules>();

  return (folder: string) => {
    const at = resolve(folder);
    const rules = made.get(at) ?? Effect.runSync(SubscriptionRef.make<ReadonlyArray<Rule>>([]));

    made.set(at, rules);

    return rules;
  };
};

export const EgressRules = Context.Reference<(folder: string) => Rules>(
  "lumkin/egress/EgressRules",
  { defaultValue: makeEgressRules },
);

export const envFrom = (rules: ReadonlyArray<Rule>): Readonly<Record<string, string>> =>
  Object.assign({}, ...rules.map(({ env }) => env));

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
