import type { Html } from "@effect/ui/html";

import type { AskItem } from "#domain/thread.ts";
import type { ThreadId } from "#queries/read-thread.ts";
import { GoogleAsk } from "./google-ask.ts";
import { ModelCard } from "./model-card.ts";
import { SearchAsk } from "./search-ask.ts";
import { SwitchAsk } from "./switch-ask.ts";
import { TelegramAsk } from "./telegram-ask.ts";

export const AskCard = <M>(
  h: Html.H<M>,
  options: {
    readonly item: AskItem;
    readonly thread: typeof ThreadId.Type;
    readonly origin: string;
    readonly connectedSearch?: M;
  },
) => {
  const { item, thread, origin } = options;
  if (item.capability === "model") {
    return item.switching === null
      ? ModelCard(h, {
          key: item.key,
          props: {
            start: "providers",
            welcome: null,
            asking: { thread, toolCallIds: item.toolCallIds },
          },
        })
      : SwitchAsk(h, {
          key: item.key,
          props: { id: item.key, thread, toolCallIds: item.toolCallIds, to: item.switching },
        });
  }
  switch (item.capability) {
    case "google":
      return GoogleAsk(h, {
        key: item.key,
        props: {
          id: item.key,
          thread,
          toolCallIds: item.toolCallIds,
          clientSaved: item.clientSaved,
          adding: item.adding,
          account: item.account,
          returnAddress: `${origin}/connections/google/finish`,
        },
      });
    case "telegram":
      return TelegramAsk(h, {
        key: item.key,
        props: {
          id: item.key,
          thread,
          toolCallIds: item.toolCallIds,
          bot: item.bot,
          paired: item.paired,
          reconnecting: false,
        },
      });
    case "search":
      return SearchAsk(h, {
        key: item.key,
        props: { id: item.key, thread, toolCallIds: item.toolCallIds, ranOut: item.ranOut },
        ...(options.connectedSearch === undefined
          ? {}
          : { onEmit: { Connected: () => options.connectedSearch } }),
      });
  }
};
