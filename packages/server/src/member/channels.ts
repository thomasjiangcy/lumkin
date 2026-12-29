import { Channels } from "#external/channel.ts";
import { telegramChannel } from "#telegram/channel.ts";

export const MemberChannels = Channels.layerFrom(telegramChannel);
