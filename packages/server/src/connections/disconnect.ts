import { Effect, Option } from "effect";

import type { Disconnecting } from "@lumkin/api";
import { CalendarSync } from "#calendar/sync.ts";
import { service } from "#google/calendars.ts";
import { isOperator } from "#control/members.ts";
import { clearShared } from "#control/settings.ts";
import { unlinkMember } from "#control/linked.ts";
import { Member } from "#member/member.ts";
import { remove } from "#machines/machines.ts";
import { McpServers } from "#mcp/servers.ts";
import { currentProvider } from "#model/models.ts";
import {
  connectedProviders,
  forgetProvider,
  type Provider,
  providerNames,
} from "#model/providers.ts";
import { updateSetting } from "#settings.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, disconnectAsked } from "#thread/asks.ts";
import { closeAnswered } from "#telegram/closing.ts";
import { TranscriptionModels } from "#transcription/local/models.ts";
import { TranscriptionProblem } from "#transcription/problem.ts";
import { Updates } from "#updates.ts";
import { Cloudflare } from "./cloudflare.ts";
import { Google } from "./google.ts";
import { Parallel } from "./parallel.ts";
import { Telegram } from "./telegram.ts";

export const withoutProvider = Effect.fn("disconnect.withoutProvider")(function* (
  provider: Provider,
) {
  const current = yield* currentProvider;
  const others = (yield* connectedProviders).filter((other) => other !== provider);
  const inUse = provider === current;

  return { inUse, next: (inUse ? others[0] : current) ?? null };
});

const forget = Effect.fn("disconnect.forget")(function* (from: typeof Disconnecting.Type) {
  switch (from.kind) {
    case "google": {
      const calendars = yield* CalendarSync;
      const account = { service, account: from.account };

      yield* calendars.release(account);
      yield* Effect.flatMap(Google, ({ disconnect }) => disconnect(from.account));
      yield* calendars.forget(account);
      return yield* Effect.flatMap(McpServers, ({ signOut }) => signOut(from.account));
    }
    case "model": {
      const { inUse, next } = yield* withoutProvider(from.provider);

      if (inUse && next !== null) {
        yield* updateSetting("model.provider", next);
      }
      return yield* forgetProvider(from.provider);
    }
    case "search":
      return yield* Effect.flatMap(Parallel, ({ forget }) => forget);
    case "transcription": {
      const { id } = yield* Member;

      yield* Effect.flatMap(TranscriptionModels, ({ cancel }) => cancel(id));
      yield* clearShared("transcription.provider");
      yield* Effect.flatMap(TranscriptionProblem, ({ became }) => became(null));
      return yield* Effect.flatMap(Cloudflare, ({ forget }) => forget);
    }
    case "telegram":
      return (yield* isOperator)
        ? yield* Effect.flatMap(Telegram, ({ forget }) => forget)
        : yield* Effect.flatMap(Member, ({ id }) => unlinkMember("telegram", id));
    case "machine":
      return yield* remove(from.id);
  }
});

export const disconnectedResult = (from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return `The owner disconnected ${from.account}, so you can't use it anymore. Your copy of its calendars is gone, and so are the reminders about those events.`;
    case "model":
      return `The owner disconnected their ${providerNames[from.provider]}.`;
    case "search":
      return "The owner disconnected their Parallel account. You can still search the web, up to a lower limit.";
    case "transcription":
      return "The owner turned off transcription, so audio isn't turned into text anymore, for them or anyone they've invited.";
    case "telegram":
      return `The owner disconnected Telegram, which they used through @${from.account}. Nothing you say in a Telegram thread reaches them on Telegram now.`;
    case "machine":
      return `The owner removed ${from.name}. It can't connect anymore.`;
  }
};

export const disconnect = Effect.fn("disconnect.accept")(function* (
  threadId: string,
  toolCallId: string,
) {
  const from = yield* disconnectAsked(threadId, toolCallId);

  if (Option.isNone(from)) {
    return false;
  }
  const bot = yield* Effect.flatMap(Telegram, ({ bot }) => bot);

  yield* forget(from.value);
  yield* acceptAsk(threadId, toolCallId, disconnectedResult(from.value));
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  yield* carryOn(threadId);
  if (from.value.kind === "telegram" && Option.isSome(bot)) {
    yield* closeAnswered(bot.value);
  }
  return true;
});
