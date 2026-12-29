import { Clock, Effect } from "effect";

import type { WordsToShare } from "@lumkin/api/held.ts";
import { keptAutomations } from "#automations/automations.ts";
import { startRun } from "#automations/start.ts";
import type { Outcome } from "#held/actions.ts";
import { latestMessages } from "#looks/chats.ts";
import { isLook } from "#looks/looks.ts";
import { ownerName } from "#people.ts";
import { ownersZone } from "#settings.ts";
import { threadChanged } from "#thread/events.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { tellRequest } from "./request.ts";
import { type Source, sourceNow } from "./sources.ts";

const isAsItWas = (source: Source) =>
  Effect.map(sourceNow(source), (now) => now?.version === source.version);

export const share = Effect.fn("sharing.share")(
  function* ({ group, words, from, until }: typeof WordsToShare.Type) {
    const now = yield* Clock.currentTimeMillis;
    const outdated = { state: "outdated" } satisfies Outcome;

    if (until !== null && until <= now) {
      return outdated;
    }
    const same = yield* Effect.forEach(from, isAsItWas, { concurrency: "unbounded" });
    const look = (yield* keptAutomations()).find(
      (each) => isLook(each) && each.threadId === group.threadId && !each.blocked,
    );

    if (same.includes(false) || look === undefined) {
      return outdated;
    }
    const { threadId } = yield* startRun(look.id, now, now, {
      text: tellRequest({
        now,
        zone: yield* ownersZone,
        owner: (yield* ownerName()) ?? null,
        words,
      }),
      recent: yield* latestMessages(look),
    });

    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* threadChanged(threadId);

    return { state: "done", link: undefined } satisfies Outcome;
  },
  Effect.catchTag("CallFailed", ({ message }) =>
    Effect.succeed({ state: "failed", problem: message } satisfies Outcome),
  ),
);
