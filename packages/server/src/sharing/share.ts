import { Clock, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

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
import { Updates } from "#updates.ts";
import { alwaysAllow } from "./records.ts";
import { tellRequest } from "./request.ts";
import { type Source, sourceNow } from "./sources.ts";

const isAsItWas = (source: Source) =>
  Effect.map(sourceNow(source), (now) => now?.version === source.version);

export const share = Effect.fn("sharing.share")(
  function* (action: typeof WordsToShare.Type, answer: string | null) {
    const { group, words, from, record, until } = action;
    const lasting = answer ?? (record?.kind === "note" ? "record" : null);
    const sql = yield* SqlClient.SqlClient;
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
    const request = {
      text: tellRequest({
        now,
        zone: yield* ownersZone,
        owner: (yield* ownerName()) ?? null,
        words,
        always: lasting === null ? null : { from, answer: lasting },
      }),
      recent: yield* latestMessages(look),
    };
    const started = yield* sql.withTransaction(
      Effect.gen(function* () {
        return lasting === null || (yield* alwaysAllow(action, lasting))
          ? Option.some(yield* startRun(look.id, now, now, request))
          : Option.none();
      }),
    );

    if (Option.isNone(started)) {
      return outdated;
    }
    if (answer !== null) {
      yield* Effect.flatMap(Updates, ({ send }) => send({ type: "calendar-changed" }));
    }
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* threadChanged(started.value.threadId);

    return { state: "done", link: undefined } satisfies Outcome;
  },
  Effect.catchTag("CallFailed", ({ message }) =>
    Effect.succeed({ state: "failed", problem: message } satisfies Outcome),
  ),
);
