import { Clock, Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { type EmailService, EmailServices, type FoundThread } from "#email/services.ts";
import { addArrival, forgetArrivals } from "./arrivals.ts";

const late = Duration.toMillis("1 hour");
const longestBack = Duration.toMillis("3 days");
const pageSize = 50;
const mostPages = 4;

const addressIn = (from: string) => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase();

const progressOf = Effect.fnUntraced(function* (account: string, now: number) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly startedAt: number; readonly upTo: number }>`
    select started_at as startedAt, up_to as upTo from email_checks where account = ${account}
  `;

  if (found === undefined) {
    yield* sql`insert into email_checks ${sql.insert({ account, started_at: now, up_to: now })}`;
  }

  return found;
});

const newSince = Effect.fnUntraced(function* (
  { search }: EmailService,
  account: string,
  since: number,
) {
  const all: Array<FoundThread> = [];
  let after: string | undefined;

  for (let page = 0; page < mostPages; page++) {
    const { found, next } = yield* search(account, {
      query: { since, inInbox: true },
      limit: pageSize,
      after,
    });

    all.push(...found);
    after = next;

    if (next === undefined) {
      break;
    }
  }

  return all;
});

const checkAccount = Effect.fn("arrivals.checkEmail")(function* (
  service: EmailService,
  account: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const progress = yield* progressOf(account, now);

  if (progress === undefined) {
    return;
  }
  const since = Math.max(progress.startedAt, progress.upTo - late, now - longestBack);
  const threads = yield* newSince(service, account, since);
  const fromOthers = threads.filter(
    ({ from, at }) => at >= since && addressIn(from) !== account.toLowerCase(),
  );

  yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const { id, from, subject, snippet, at } of fromOthers) {
        yield* addArrival({
          source: "email",
          account,
          externalId: id,
          sender: from,
          title: subject,
          text: snippet,
          arrivedAt: at,
        });
      }
      yield* sql`update email_checks set up_to = ${now} where account = ${account}`;
    }),
  );
  yield* Effect.annotateCurrentSpan({ "arrivals.found": fromOthers.length });
});

export const checkEmail = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const readable = new Map<string, EmailService>();

  for (const service of yield* EmailServices) {
    for (const { account, permissions } of yield* service.accounts) {
      if (permissions.includes("read_email")) {
        readable.set(account, service);
      }
    }
  }
  const known = yield* sql<{ readonly account: string }>`
    select account from email_checks
    union select account from arrivals where source = 'email'
  `;

  for (const { account } of known) {
    if (!readable.has(account)) {
      yield* forgetArrivals("email", account);
      yield* sql`delete from email_checks where account = ${account}`;
    }
  }
  for (const [account, service] of readable) {
    yield* checkAccount(service, account).pipe(
      Effect.catchTag("EmailFailed", () =>
        Effect.logWarning("Couldn't check an account for new email"),
      ),
    );
  }

  return readable.size;
});
