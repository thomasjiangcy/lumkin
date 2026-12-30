import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { Connection } from "@lumkin/api";

import { problemOf } from "#domain/problems.ts";
import { ReadConnections } from "#queries/read-connections.ts";
import {
  ChannelDisconnected,
  GoogleDisconnected,
  ReconnectChannel,
} from "#thread/components/disconnected.ts";
import { ModelCard, startFor } from "#thread/components/model-card.ts";
import { ModelDisconnected } from "#thread/components/model-disconnected.ts";
import { NotificationsAsk } from "#thread/components/notifications-ask.ts";
import { TranscriptionStopped } from "#thread/components/transcription-stopped.ts";

export const Reconnectable = Schema.Literals([
  "model",
  "telegram",
  "whatsapp",
  "transcription",
  "notifications",
  "google",
]);

export const ReconnectPageMessage = UiSchema.TaggedEnum({
  ChangedConnections: {},
  RequestedReconnect: {},
  CancelledReconnect: {},
  FinishedReconnect: {},
});

export const ReconnectPageNoDeps = Html.component({
  name: "ReconnectPage",
  props: Schema.Struct({ kind: Reconnectable }),
  model: Schema.Struct({
    connections: Schema.NullOr(Schema.Array(Connection)),
    reconnecting: Schema.Boolean,
    done: Schema.Boolean,
  }),
  message: ReconnectPageMessage,
  queries: {
    connections: {
      query: ReadConnections,
      args: () => ({}),
      onChange: () => ReconnectPageMessage.ChangedConnections(),
    },
  },
}).make({
  init: () => ({ connections: null, reconnecting: false, done: false }),
  update: {
    ChangedConnections: ($) => {
      const { kind } = $.props;
      const now = $.queries.connections;

      if (!AsyncResult.isSuccess(now)) {
        return $.model;
      }
      if (needsYou(kind, now.value)) {
        return $.evolve({ connections: now.value });
      }
      const signingIn = kind === "model" && $.model.reconnecting;
      const pairing = $.model.reconnecting && !now.value.some((each) => each.kind === kind);

      return $.evolve({ done: (done) => done || !(signingIn || pairing) });
    },
    RequestedReconnect: ($) => $.evolve({ reconnecting: true }),
    CancelledReconnect: ($) => {
      const now = $.queries.connections;

      return AsyncResult.isSuccess(now) && !needsYou($.props.kind, now.value)
        ? $.evolve({ done: true })
        : $.evolve({ reconnecting: false });
    },
    FinishedReconnect: ($) => $.evolve({ done: true }),
  },
  view: (h, { connections, reconnecting, done }) => {
    const { kind } = h.props;
    const main = h.main.class("in-app", "sheet");
    const page = done ? main.attr("data-done", "") : main;
    if (kind === "notifications") {
      return page.children(
        NotificationsAsk(h, {
          key: "notifications",
          props: { id: "notifications", asked: null },
          onEmit: { Connected: () => ReconnectPageMessage.FinishedReconnect() },
        }),
      );
    }
    if (connections === null) {
      return page;
    }

    const broken = connections.find((each) => each.kind === kind && problemOf(each) !== null);

    if (broken?.kind === "telegram" || broken?.kind === "whatsapp") {
      return page.children(
        reconnecting
          ? ReconnectChannel(h, {
              channel: broken,
              cancel: ReconnectPageMessage.CancelledReconnect(),
            })
          : ChannelDisconnected(h, {
              channel: broken,
              reconnect: ReconnectPageMessage.RequestedReconnect(),
            }),
      );
    }
    if (broken?.kind === "google") {
      return page.children(GoogleDisconnected(h, broken.account));
    }
    const problem = broken === undefined ? null : problemOf(broken);

    if (problem?.kind === "transcription") {
      return page.children(
        TranscriptionStopped(h, {
          key: "transcription-stopped",
          props: { provider: problem.provider, problem: problem.problem },
        }),
      );
    }
    if (kind !== "model") {
      return page;
    }
    const refused = problem?.kind === "model" ? problem.provider : null;

    return page.children(
      refused === null || reconnecting
        ? ModelCard(h, {
            key: "model",
            props: { start: startFor(refused), welcome: null },
            onEmit: {
              Connected: () => ReconnectPageMessage.FinishedReconnect(),
              Left: () => ReconnectPageMessage.FinishedReconnect(),
            },
          })
        : ModelDisconnected(h, {
            key: `model-disconnected-${refused}`,
            props: {
              provider: refused,
              others: connections.flatMap((each) =>
                each.kind === "model" && each.provider !== refused ? [each.provider] : [],
              ),
            },
            onEmit: { Reconnecting: () => ReconnectPageMessage.RequestedReconnect() },
          }),
    );
  },
});

const needsYou = (
  kind: typeof Reconnectable.Type,
  connections: ReadonlyArray<typeof Connection.Type>,
) => {
  const all = connections.filter((each) => each.kind === kind);

  return (
    kind === "notifications" ||
    all.some((each) => problemOf(each) !== null) ||
    (kind === "model" && all.length === 0)
  );
};

export const ReconnectPage = ReconnectPageNoDeps.pipe(Component.provide([ReadConnections.layer]));
