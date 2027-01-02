import { Command, Route, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import { LumkinApi } from "@lumkin/api";
import { Id } from "@lumkin/api/ids.ts";

import { BuilderFlame } from "#components/builder-flame.ts";
import { ReadWork } from "#queries/read-work.ts";
import { PieceView, SayBox } from "./piece-view.ts";
import { lineOf, words } from "./words.ts";

export const BuildRoute = Route.union({
  All: Route.make("/build"),
  Piece: Route.make("/build/:id", { params: { id: Id } }),
});
type BuildRoute = typeof BuildRoute.Type;

export const BuildPageMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: BuildRoute },
  Typed: { at: Schema.String, text: Schema.String },
  Said: {},
  Started: { id: Schema.NullOr(Id) },
  Went: { id: Id },
  Disconnected: {},
});

export class StartPiece extends Command.Service<StartPiece>()("work/StartPiece", {
  args: { text: Schema.String },
  success: BuildPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return ({ text }) =>
        work.start({ payload: { text, key: crypto.randomUUID() } }).pipe(
          Effect.match({
            onSuccess: ({ id }) => BuildPageMessage.Started({ id }),
            onFailure: () => BuildPageMessage.Started({ id: null }),
          }),
        );
    }),
  );
}

export class DisconnectGitHub extends Command.Service<DisconnectGitHub>()("work/DisconnectGitHub", {
  args: {},
  success: Schema.Void,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return () => Effect.ignore(work.disconnectGitHub());
    }),
  );
}

const all = "all";

const goTo = (id: string) =>
  Router.push(BuildRoute, { _tag: "Piece", params: { id }, search: {} }).pipe(Command.asNoop);

export const BuildPage = Html.component({
  name: "BuildPage",
  props: Schema.Struct({ route: BuildRoute, enterSends: Schema.Boolean }),
  model: Schema.Struct({
    route: BuildRoute,
    drafts: Schema.Record(Schema.String, Schema.String),
    starting: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: BuildPageMessage,
  queries: { work: { query: ReadWork, args: () => ({}) } },
}).make({
  init: ($) => ({ route: $.props.route, drafts: {}, starting: false, failed: false }),
  subscriptions: ({ model }) => [
    Router.subscription(BuildRoute, model.route, (route) =>
      BuildPageMessage.ChangedRoute({ route }),
    ),
  ],
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }).viewTransition(["went"]),
    Typed: ($, { at, text }) =>
      $.evolve({ failed: false, drafts: (drafts) => ({ ...drafts, [at]: text }) }),
    Said: ($) => {
      const text = ($.model.drafts[all] ?? "").trim();

      return text === "" || $.model.starting
        ? $.model
        : $.evolve({ starting: true, failed: false }).run(StartPiece.make({ text }));
    },
    Started: ($, { id }) =>
      id === null
        ? $.evolve({ starting: false, failed: true })
        : $.evolve({
            starting: false,
            drafts: (drafts) => ({ ...drafts, [all]: "" }),
          }).run(goTo(id)),
    Went: ($, { id }) => $.run(goTo(id)),
    Disconnected: ($) => $.run(DisconnectGitHub.make({}).pipe(Command.asNoop)),
  },
  view: (h, { route, drafts, starting, failed }) => {
    const { enterSends } = h.props;
    const { work } = h.queries;
    const found = AsyncResult.isSuccess(work) ? work.value : null;
    const github = found?.work?.github ?? null;
    const isPiece = route._tag === "Piece";
    const isWorking =
      starting ||
      (found?.work?.pieces ?? []).some(
        ({ id, working }) => working && (!isPiece || id === route.params.id),
      );

    return h.main.class("build-page", isWorking && "working").children(
      h.a
        .class("way-back")
        .attr("href", isPiece ? "/build" : "/")
        .children(BuilderFlame(h), h.span.children(isPiece ? words.allWork : words.everyday)),
      isPiece
        ? PieceView(h, {
            key: route.params.id,
            props: { id: route.params.id, draft: drafts[route.params.id] ?? "", enterSends },
            onEmit: {
              Typed: ({ text }) => BuildPageMessage.Typed({ at: route.params.id, text }),
              Went: ({ id }) => BuildPageMessage.Went({ id }),
            },
          })
        : h.div
            .key(all)
            .class("all-work")
            .children(
              h.ul.children(
                ...(found?.work?.pieces ?? []).map((line) => {
                  const { name, standing } = lineOf(line);

                  return h.li
                    .key(line.id)
                    .children(
                      h.a
                        .attr("href", `/build/${line.id}`)
                        .children(
                          h.span.class("name").children(name),
                          h.span.class("standing").children(standing),
                        ),
                    );
                }),
              ),
              h.footer.children(
                h.p
                  .class("row")
                  .attr("role", "status")
                  .children(
                    found?.connected === false
                      ? words.lost
                      : found?.work?.hasModel === false
                        ? words.noModel
                        : failed
                          ? words.notSent
                          : null,
                  ),
                SayBox(h, {
                  draft: drafts[all] ?? "",
                  enterSends,
                  label: words.ask,
                  typed: (text) => BuildPageMessage.Typed({ at: all, text }),
                  said: BuildPageMessage.Said(),
                  stop: null,
                  closed: starting || found?.work?.hasModel === false,
                }),
                github !== null &&
                  h.p
                    .key("github")
                    .class("connected")
                    .children(
                      h.span.children(words.gitHubAs(github.account)),
                      h.button
                        .attr("type", "button")
                        .on("click", BuildPageMessage.Disconnected())
                        .children(words.disconnect),
                    ),
              ),
            ),
    );
  },
});
