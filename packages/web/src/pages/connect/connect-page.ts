import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { ConnectionState, Linkable } from "@lumkin/api";
import { Flame } from "#components/flame.ts";
import { ReadConnection } from "#queries/read-connection.ts";
import { GoogleAsk } from "#thread/components/google-ask.ts";
import { ModelCard } from "#thread/components/model-card.ts";
import { SearchAsk } from "#thread/components/search-ask.ts";
import { TelegramAsk } from "#thread/components/telegram-ask.ts";

type State = typeof ConnectionState.Type;

export const ConnectPageMessage = UiSchema.TaggedEnum({
  ChangedConnection: { state: Schema.NullOr(ConnectionState) },
  ConnectedCard: {},
});

type H = Html.H<typeof ConnectPageMessage.Type>;

const named: Readonly<Record<typeof Linkable.Type, string>> = {
  model: "Your model",
  search: "Web search",
  google: "Google",
  telegram: "Telegram",
};

const finished = (first: State, now: State) => {
  switch (now._tag) {
    case "model":
      return (
        first._tag === "model" &&
        now.providers.some((provider) => !first.providers.includes(provider))
      );
    case "search":
      return first._tag === "search" && !first.connected && now.connected;
    case "google":
      return first._tag === "google" && now.accounts > first.accounts;
    case "telegram":
      return first._tag === "telegram" && now.paired && (!first.paired || now.bot !== first.bot);
  }
};

const Card = (h: H, state: State, origin: string) => {
  const asked = { thread: null, toolCallIds: [] };

  switch (state._tag) {
    case "model":
      return ModelCard(h, {
        props: { start: "providers", welcome: null },
        onEmit: { Connected: () => ConnectPageMessage.ConnectedCard(), Left: () => undefined },
      });
    case "search":
      return SearchAsk(h, {
        props: { id: "connect-search", ...asked },
        onEmit: { Connected: () => ConnectPageMessage.ConnectedCard() },
      });
    case "google":
      return GoogleAsk(h, {
        props: {
          id: "connect-google",
          ...asked,
          clientSaved: state.clientSaved,
          adding: state.accounts > 0,
          account: null,
          returnAddress: `${origin}/connections/google/finish`,
        },
      });
    case "telegram":
      return TelegramAsk(h, {
        props: { id: "connect-telegram", ...asked, bot: state.bot, paired: state.paired },
      });
  }
};

export const ConnectPageNoDeps = Html.component({
  name: "ConnectPage",
  props: Schema.Struct({ name: Linkable, origin: Schema.String }),
  model: Schema.Struct({ first: Schema.NullOr(ConnectionState), connected: Schema.Boolean }),
  message: ConnectPageMessage,
  queries: {
    state: {
      query: ReadConnection,
      args: ({ props }) => ({ name: props.name }),
      onChange: (result) =>
        ConnectPageMessage.ChangedConnection({
          state: AsyncResult.isSuccess(result) ? result.value : null,
        }),
    },
  },
}).make({
  init: () => ({ first: null, connected: false }),
  update: {
    ChangedConnection: ($, { state }) =>
      $.model.first === null && state !== null ? $.evolve({ first: state }) : $.model,
    ConnectedCard: ($) => $.evolve({ connected: true }),
  },
  view: (h, { first, connected }) => {
    const result = h.queries.state;
    const now = AsyncResult.isSuccess(result) ? result.value : null;
    const done = connected || (first !== null && now !== null && finished(first, now));

    return h.main.class("connect-page").children(
      h.div.class("connect-brand").children(Flame(h), h.span.children("Lumkin")),
      done
        ? h.div
            .class("connect-done")
            .attr("role", "status")
            .children(
              h.p.class("connect-title").children(`${named[h.props.name]} is connected`),
              h.p
                .class("connect-note")
                .children("Lumkin is carrying on where you asked. You can close this page."),
            )
        : now !== null && Card(h, now, h.props.origin),
    );
  },
});

export const ConnectPage = ConnectPageNoDeps.pipe(Component.provide([ReadConnection.layer]));
