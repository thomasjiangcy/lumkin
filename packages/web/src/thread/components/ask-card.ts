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
  const { key, ask, toolCallIds } = item;

  switch (ask.kind) {
    case "model":
      return ModelCard(h, {
        key,
        props: { start: "providers", welcome: null, asking: { thread, toolCallIds } },
      });
    case "switch-model":
      return SwitchAsk(h, { key, props: { id: key, thread, toolCallIds, to: ask.to } });
    case "google":
      return GoogleAsk(h, {
        key,
        props: {
          id: key,
          thread,
          toolCallIds,
          clientSaved: ask.clientSaved,
          adding: ask.adding,
          account: null,
          returnAddress: `${origin}/connections/google/finish`,
        },
      });
    case "telegram":
      return TelegramAsk(h, {
        key,
        props: {
          id: key,
          thread,
          toolCallIds,
          bot: ask.bot,
          paired: ask.paired,
          reconnecting: false,
        },
      });
    case "search":
      return SearchAsk(h, {
        key,
        props: { id: key, thread, toolCallIds, ranOut: ask.ranOut },
        ...(options.connectedSearch === undefined
          ? {}
          : { onEmit: { Connected: () => options.connectedSearch } }),
      });
  }
};
