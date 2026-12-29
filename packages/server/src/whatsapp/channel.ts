import { Duration, Effect, Option, Stream } from "effect";

import type { Arrived, Channel, Connection } from "#external/channel.ts";
import { addedIn, arrivedIn } from "./arrived.ts";
import { downloadThrough } from "./files.ts";
import { handle, readMessage } from "./message.ts";
import { sendingThrough } from "./sending.ts";
import { type Account, provider, WhatsApp } from "./whatsapp.ts";

export const connectedTo = (number: string): Channel["connection"] => ({
  connected: { kind: "whatsapp", account: number },
  result: `The owner paired their WhatsApp account with yours, ${number}. Their messages to it reach you in a thread of its own, and your replies there go back to them on WhatsApp.`,
});

const askedFor = Duration.seconds(5);

const withGroup = (whatsApp: typeof WhatsApp.Service) =>
  Effect.fnUntraced(function* (arrived: Arrived) {
    if (!("external" in arrived)) {
      return arrived;
    }
    if (arrived.kind !== "added" && arrived.external.audience === "private") {
      return arrived;
    }
    const group = yield* whatsApp
      .group(arrived.external.id)
      .pipe(Effect.timeout(askedFor), Effect.option);

    if (Option.isNone(group)) {
      return arrived;
    }
    const { name, broadcast } = group.value;

    return arrived.kind === "added"
      ? { ...arrived, broadcast, external: { ...arrived.external, name } }
      : { ...arrived, external: { ...arrived.external, name } };
  });

const channelThrough = (whatsApp: typeof WhatsApp.Service, account: Account): Channel => {
  const self = { number: account.number, lid: account.lid };

  return {
    provider,
    name: "WhatsApp",
    handle,
    connection: connectedTo(account.number),
    listen: (take) =>
      whatsApp.listen(account, (happened) =>
        Effect.flatMap(
          Effect.forEach(
            [
              ...addedIn(self, happened),
              ...(happened["messages.upsert"]?.messages ?? []).flatMap((message) =>
                Option.toArray(arrivedIn(self, JSON.parse(JSON.stringify(message)))),
              ),
            ],
            withGroup(whatsApp),
          ),
          take,
        ),
      ),
    read: (payload) => readMessage(self, payload),
    download: ({ ref, size }) => downloadThrough(whatsApp, ref, size),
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
