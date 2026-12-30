import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import type { Connection } from "@lumkin/api";
import { ChannelProvider } from "@lumkin/api/providers.ts";
import { GoogleMark, TelegramMark, WhatsAppMark } from "#components/logos.ts";
import { problemOf, problemTitle } from "#domain/problems.ts";
import { AskFlag, AskHead } from "./ask.ts";
import { GoogleSignIn, googleSignInAddress } from "./google-sign-in.ts";
import { TelegramAsk } from "./telegram-ask.ts";
import { WhatsAppAsk } from "./whatsapp-ask.ts";
import { words } from "#words.ts";

export const Disconnected = <M>(
  h: Html.H<M>,
  card: {
    readonly key: string;
    readonly mark: View.Content<M, never>;
    readonly title: string;
    readonly meaning: string;
    readonly reconnect: M | null;
    readonly flag?: string | null;
    readonly disabled?: boolean;
    readonly others?: ReadonlyArray<View.Content<M, never>>;
  },
) =>
  h.div
    .key(card.key)
    .class("ask", "paper", "disconnected")
    .attrs({ role: "alert", "aria-labelledby": `${card.key}-title` })
    .children(
      AskHead(
        h,
        {
          id: `${card.key}-title`,
          mark: card.mark,
          badge: h.span.class("ask-badge").attr("aria-hidden", "true").children("!"),
          title: card.title,
        },
        h.p.class("ask-facts").children(card.meaning),
        AskFlag(h, card.flag ?? null),
      ),
      (card.reconnect !== null || card.others !== undefined) &&
        h.div.class("ask-actions").children(
          ...(card.others ?? []),
          card.reconnect !== null &&
            h.button
              .class("button", "primary")
              .attr("type", "button")
              .disabled(card.disabled ?? false)
              .on("click", card.reconnect)
              .children(words.buttonsReconnect),
        ),
    );

type Channel = Extract<
  typeof Connection.Type,
  { readonly kind: typeof ReconnectingChannel.Type.kind }
>;

export const ReconnectingChannel = Schema.Struct({
  kind: ChannelProvider,
  account: Schema.String,
});

const meaningOf = (channel: Channel) => {
  if (channel.kind === "telegram") {
    return channel.canReconnect
      ? words.reconnectChannel({ app: words.servicesTelegram })
      : words.reconnectTelegramByOwner;
  }
  if (!channel.canReconnect) {
    return words.reconnectWhatsappByOwner;
  }
  switch (channel.problem) {
    case "blocked":
      return words.reconnectWhatsappBlocked;
    case "outdated":
      return words.reconnectWhatsappOutdated;
    default:
      return words.reconnectChannel({ app: words.servicesWhatsapp });
  }
};

const isOutdated = (channel: Channel) =>
  channel.kind === "whatsapp" && channel.problem === "outdated";

export const ChannelDisconnected = <M>(
  h: Html.H<M>,
  options: { readonly channel: Channel; readonly reconnect: M },
) => {
  const { channel, reconnect } = options;
  const problem = problemOf(channel);

  return (
    problem !== null &&
    Disconnected(h, {
      key: `${channel.kind}-disconnected`,
      mark: channel.kind === "telegram" ? TelegramMark(h) : WhatsAppMark(h),
      title: problemTitle(problem),
      meaning: meaningOf(channel),
      reconnect: channel.canReconnect && !isOutdated(channel) ? reconnect : null,
    })
  );
};

export const GoogleDisconnected = <M>(h: Html.H<M>, account: string) =>
  Disconnected(h, {
    key: `google-disconnected-${account}`,
    mark: GoogleMark(h),
    title: problemTitle({ kind: "google", account }),
    meaning: words.reconnectGoogle,
    reconnect: null,
    others: [
      GoogleSignIn(h, `${googleSignInAddress}?${new URLSearchParams({ account }).toString()}`),
    ],
  });

export const ReconnectChannel = <M>(
  h: Html.H<M>,
  options: { readonly channel: typeof ReconnectingChannel.Type; readonly cancel: M },
) => {
  const { kind, account } = options.channel;
  const key = `${kind}-reconnect`;
  const shared = { id: key, thread: "main" as const, toolCallId: null };
  const onEmit = { Cancelled: () => options.cancel };

  return kind === "telegram"
    ? TelegramAsk(h, { key, props: { ...shared, reconnecting: account }, onEmit })
    : WhatsAppAsk(h, { key, props: { ...shared, reconnecting: true }, onEmit });
};
