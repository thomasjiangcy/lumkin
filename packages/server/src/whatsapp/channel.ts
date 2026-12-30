import { Duration, Effect, Option, Stream } from "effect";

import type { Arrived, Channel, Connection } from "#external/channel.ts";
import { addedIn, answerIn, arrivedIn, deletedIn, editedIn, nameIn, sharedIn } from "./arrived.ts";
import type { Answer } from "./answers.ts";
import type { Self } from "./addresses.ts";
import { handle, readMessage, timerIn } from "./message.ts";
import { sendingThrough } from "./sending.ts";
import { type Account, type Happened, provider, WhatsApp } from "./whatsapp.ts";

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
    const { name, admins, broadcast } = group.value;

    switch (arrived.kind) {
      case "added":
        return { ...arrived, broadcast, external: { ...arrived.external, name } };
      case "deleted":
        return { ...arrived, byAdmin: admins.includes(arrived.by) };
      default:
        return { ...arrived, external: { ...arrived.external, name } };
    }
  });

const asSaved = (sent: unknown): unknown => JSON.parse(JSON.stringify(sent));

const readingAll = (self: Self) => {
  const names = new Map<string, string>();

  return (happened: Happened, answers: ReadonlyArray<Answer>): ReadonlyArray<Arrived> => {
    const messages = (happened["messages.upsert"]?.messages ?? []).map(asSaved);
    const history = (happened["messaging-history.set"]?.messages ?? []).map(asSaved);
    const changes = (happened["messages.update"] ?? []).map(asSaved);

    for (const [id, name] of messages.flatMap((message) => Option.toArray(nameIn(message)))) {
      names.set(id, name);
    }
    return [
      ...addedIn(self, happened),
      ...sharedIn(self, history, names),
      ...messages.flatMap((message) => Option.toArray(arrivedIn(self, message))),
      ...changes.flatMap((change) =>
        Option.toArray(Option.orElse(editedIn(self, change, names), () => deletedIn(change))),
      ),
      ...answers.flatMap((answer) => Option.toArray(answerIn(asSaved(answer.message), answer))),
    ];
  };
};

const channelThrough = (whatsApp: typeof WhatsApp.Service, account: Account): Channel => {
  const self = { number: account.number, lid: account.lid };

  return {
    provider,
    name: "WhatsApp",
    handle,
    connection: connectedTo(account.number),
    listen: (take) => {
      const arrivedNow = readingAll(self);

      return whatsApp.listen(account, (happened, answers) =>
        Effect.gen(function* () {
          for (const message of happened["messages.upsert"]?.messages ?? []) {
            const timer = timerIn(asSaved(message));

            if (Option.isSome(timer)) {
              yield* whatsApp.keepTimer(...timer.value);
            }
          }
          yield* take(yield* Effect.forEach(arrivedNow(happened, answers), withGroup(whatsApp)));
        }),
      );
    },
    read: (payload) => readMessage(self, payload),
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
