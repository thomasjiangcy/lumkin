import { Effect, Option, Stream } from "effect";

import type { Channel, Connection } from "#external/channel.ts";
import { SourceUnavailable } from "#files/sources.ts";
import { arrivedIn } from "./arrived.ts";
import { readMessage } from "./message.ts";
import { sendingThrough } from "./sending.ts";
import { type Account, provider, WhatsApp } from "./whatsapp.ts";

export const connectedTo = (number: string): Channel["connection"] => ({
  connected: { kind: "whatsapp", account: number },
  result: `The owner paired their WhatsApp account with yours, ${number}. Their messages to it reach you in a thread of its own, and your replies there go back to them on WhatsApp.`,
});

const channelThrough = (whatsApp: typeof WhatsApp.Service, account: Account): Channel => {
  const self = { number: account.number, lid: account.lid };

  return {
    provider,
    name: "WhatsApp",
    handle: account.number,
    connection: connectedTo(account.number),
    listen: (take) =>
      whatsApp.listen(account, (happened) =>
        take(
          (happened["messages.upsert"]?.messages ?? []).flatMap((message) =>
            Option.toArray(arrivedIn(self, JSON.parse(JSON.stringify(message)))),
          ),
        ),
      ),
    read: (payload) => readMessage(self, payload),
    download: () => Effect.fail(new SourceUnavailable()),
    ...sendingThrough(whatsApp),
  };
};

const isSameAccount = Option.makeEquivalence<Account>((a, b) => a.id === b.id);

export const whatsAppChannel: Effect.Effect<Connection, never, WhatsApp> = Effect.map(
  WhatsApp,
  (whatsApp) =>
    whatsApp.changes.pipe(
      Stream.map(Option.filter(({ stopped }) => stopped === undefined)),
      Stream.changesWith(isSameAccount),
      Stream.map(Option.map((account) => channelThrough(whatsApp, account))),
    ),
);
