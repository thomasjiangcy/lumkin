import { Clock, Effect, Option } from "effect";

import type { PermissionProblem } from "@lumkin/api";
import type { Permission, PermissionAsked } from "@lumkin/api/providers.ts";
import { permissionWords as calendarWords } from "#calendar/services.ts";
import { permissionWords as documentWords } from "#documents/services.ts";
import { permissionWords as emailWords } from "#email/services.ts";
import { carryOn, decline } from "#thread/answers.ts";
import { acceptAsk, allOpenAsks, askById, flagPermission } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";

export const permissionWords: Record<typeof Permission.Type, string> = {
  ...emailWords,
  ...calendarWords,
  ...documentWords,
};

type Service = (typeof PermissionAsked.Type)["service"];

const openFor = (service: Service, account: string) =>
  Effect.map(allOpenAsks(), (open) =>
    open.flatMap(({ thread, ask }) =>
      ask.kind === "permission" && ask.service === service && ask.account === account
        ? [{ thread, ask }]
        : [],
    ),
  );

export const permissionAsked = Effect.fn("permissions.asked")(function* (askId: string) {
  const found = Option.getOrUndefined(yield* askById(askId));

  return found?.ask.kind === "permission" ? Option.some(found.ask) : Option.none();
});

export const allowedResult = (permission: typeof Permission.Type, account: string) =>
  `The owner lets you ${permissionWords[permission]} in ${account} now.`;

export const nowAllowed = Effect.fn("permissions.nowAllowed")(function* (
  service: Service,
  account: string,
  allowed: ReadonlyArray<typeof Permission.Type>,
) {
  for (const { thread, ask } of yield* openFor(service, account)) {
    const { toolCallId, permission } = ask;

    if (allowed.includes(permission)) {
      yield* acceptAsk(thread, toolCallId, allowedResult(permission, account), {
        kind: "permission",
        service,
        account,
        permission,
      });
      yield* carryOn(thread);
    }
  }
});

export const notAllowed = Effect.fn("permissions.notAllowed")(function* (
  askId: string,
  problem: Omit<typeof PermissionProblem.Type, "at">,
) {
  const thread = yield* flagPermission(askId, {
    ...problem,
    at: yield* Clock.currentTimeMillis,
  });

  if (Option.isSome(thread)) {
    yield* threadChanged(thread.value);
  }
});

export const accountGone = Effect.fn("permissions.accountGone")(function* (
  service: Service,
  account: string,
) {
  for (const { thread, ask } of yield* openFor(service, account)) {
    yield* decline(
      thread,
      ask.toolCallId,
      `The owner disconnected ${account}, so this card closed.`,
    );
  }
});
