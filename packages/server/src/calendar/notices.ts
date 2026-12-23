import { Context, Effect } from "effect";

import { memberIds } from "#control/members.ts";
import { Members } from "#member/members.ts";
import { CalendarSync } from "./sync.ts";

export const calendarChanged = Effect.fn("calendar.changed")(function* (
  channelId: string,
  token: string,
) {
  const [memberId = ""] = token.split(".");

  if (!(yield* Effect.orDie(memberIds)).includes(memberId)) {
    return false;
  }
  const { open } = yield* Members;
  const { noticed } = Context.get(yield* open(memberId), CalendarSync);

  return yield* noticed(channelId, token);
}, Effect.scoped);
