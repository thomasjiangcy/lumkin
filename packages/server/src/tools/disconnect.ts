import { Effect, Option, Schema } from "effect";

import type { Disconnecting } from "@lumkin/api";
import { ModelProvider } from "@lumkin/api/providers.ts";
import { withoutProvider } from "#connections/disconnect.ts";
import { Cloudflare } from "#connections/cloudflare.ts";
import { Google } from "#connections/google.ts";
import { Parallel } from "#connections/parallel.ts";
import { Telegram } from "#connections/telegram.ts";
import { isOperator } from "#control/members.ts";
import { othersLinked } from "#control/linked.ts";
import { sharedSetting } from "#control/settings.ts";
import { Member } from "#member/member.ts";
import { connectedProviders, type Provider, providerNames } from "#model/providers.ts";
import { pairedBot } from "#telegram/pairing.ts";
import { makeTool, AskOwner, ToolFailed } from "./tool.ts";

const ask = (from: typeof Disconnecting.Type) =>
  new AskOwner({ asking: { kind: "disconnect", from } });

const notConnected = (what: string, connected: ReadonlyArray<string>) =>
  new ToolFailed({
    message: `${what} isn't connected. Connected: ${connected.join(", ") || "none"}.`,
  });

const google = Effect.fnUntraced(function* (asked: string | undefined) {
  const accounts = yield* Effect.orDie(Effect.flatMap(Google, ({ accounts }) => accounts));
  const account = asked ?? (accounts.length === 1 ? accounts[0] : undefined);

  if (account === undefined && accounts.length > 1) {
    return yield* new ToolFailed({ message: `Say which account: ${accounts.join(" or ")}.` });
  }
  return yield* account !== undefined && accounts.includes(account)
    ? ask({
        kind: "google",
        account,
        usedByOthers: yield* Effect.flatMap(Google, ({ usedByOthers }) => usedByOthers(account)),
      })
    : notConnected(account ?? "Google", accounts);
});

const model = Effect.fnUntraced(function* (provider: Provider) {
  const connected = yield* Effect.orDie(connectedProviders);

  return yield* connected.includes(provider)
    ? ask({ kind: "model", provider, ...(yield* Effect.orDie(withoutProvider(provider))) })
    : notConnected(`The owner's ${providerNames[provider]}`, connected);
});

const search = Effect.gen(function* () {
  const parallel = yield* Parallel;
  const key = yield* Effect.orDie(parallel.key);

  return yield* Option.isSome(key)
    ? ask({ kind: "search", withKey: true })
    : new ToolFailed({
        message:
          "The owner has no search account connected. To stop searching the web, set search.enabled to false.",
      });
});

const telegram = Effect.gen(function* () {
  const operator = yield* Effect.orDie(isOperator);
  const bot = operator
    ? yield* Effect.orDie(Effect.flatMap(Telegram, ({ bot }) => bot))
    : yield* pairedBot;
  const others = yield* Effect.orDie(
    Effect.flatMap(Member, ({ id }) => othersLinked("telegram", id)),
  );

  return yield* Option.isSome(bot)
    ? ask({
        kind: "telegram",
        account: bot.value.username,
        ends: operator ? (others ? "everyone" : "bot") : "pairing",
      })
    : new ToolFailed({ message: "Telegram isn't connected." });
});

const transcription = Effect.gen(function* () {
  if (!(yield* Effect.orDie(isOperator))) {
    return yield* new ToolFailed({
      message: "Only the person who runs this Lumkin can turn off transcription.",
    });
  }
  const provider = yield* Effect.orDie(sharedSetting("transcription.provider"));
  const account = yield* Effect.orDie(Effect.flatMap(Cloudflare, ({ account }) => account));

  return yield* Option.isSome(provider)
    ? ask({
        kind: "transcription",
        keyFor: Option.isSome(account) ? "cloudflare_workers_ai" : null,
      })
    : new ToolFailed({ message: "Transcription isn't on." });
});

export const disconnect = makeTool({
  name: "settings__disconnect",
  description:
    'Disconnects a service the owner connected, when they ask. It shows them a card in the thread to confirm, which says what changes, and waits for their answer. "google" is one Google account, with its Gmail and Calendar. "search" is their own Parallel account, which gives you more web searches: to stop searching the web, change the search.enabled setting instead. "telegram" is talking to you on Telegram. "transcription" is turning audio into text, for the owner and anyone they invited, whether Cloudflare or their own server does it. The others are what you think with.',
  parameters: Schema.Struct({
    service: Schema.Literals([
      "google",
      "search",
      "telegram",
      "transcription",
      ...ModelProvider.literals,
    ]),
    account: Schema.optionalKey(
      Schema.String.annotate({
        description: "Which Google account, by its email address, when several are connected.",
      }),
    ),
  }),
  replay: "safe",
  run: ({ service, account }) =>
    Effect.gen(function* () {
      switch (service) {
        case "google":
          return yield* google(account);
        case "search":
          return yield* search;
        case "telegram":
          return yield* telegram;
        case "transcription":
          return yield* transcription;
        default:
          return yield* model(service);
      }
    }),
});
