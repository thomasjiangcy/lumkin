import type { Effect } from "effect";

import { Channels } from "#external/channel.ts";
import { telegramChannel } from "#telegram/channel.ts";
import { whatsAppChannel } from "#whatsapp/channel.ts";

export const MemberChannels = Channels.layerFrom<
  Effect.Services<typeof telegramChannel | typeof whatsAppChannel>
>(telegramChannel, whatsAppChannel);
