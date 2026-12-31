import { randomUUID } from "node:crypto";

import { Duration, Effect, Layer, Option, Schedule } from "effect";
import { HttpClientRequest } from "effect/http";

import type { Permission } from "@lumkin/api/providers.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import type { BeforeAllowing } from "#connections/connectors.ts";
import {
  isOperator,
  memberIds,
  memberName,
  nameOf,
  operatorId,
  unnamed,
} from "#control/members.ts";
import { settleAsks } from "#member/asking.ts";
import { Member } from "#member/member.ts";
import { OtherLumkins } from "#member/others.ts";
import { allOpenAsks } from "#thread/asks.ts";
import { askPlainly } from "./drive-api.ts";

const checkedEvery = Duration.seconds(10);

const services = ["drive", "docs", "sheets", "slides"].map((name) => `${name}.googleapis.com`);

const turnOnPage = Effect.gen(function* () {
  const { urls, client } = yield* GoogleSetup;
  const project = Option.match(yield* client, {
    onNone: () => undefined,
    onSome: ({ clientId }) => /^\d+/.exec(clientId)?.[0],
  });
  const page = new URL(urls.turnOn);

  page.searchParams.set("apiid", services.join(","));
  if (project !== undefined) {
    page.searchParams.set("project", project);
  }
  return page.href;
});

const stateOf = Effect.fnUntraced(function* (account: string) {
  const { urls } = yield* GoogleSetup;
  const each = yield* Effect.forEach(
    [`${urls.drive}/files?pageSize=1&fields=files(id)`, `${urls.sheets}/spreadsheets/none`],
    (address) =>
      askPlainly(account, HttpClientRequest.get(address), () => Effect.void).pipe(
        Effect.as("on" as const),
        Effect.catchTags({
          NotThere: () => Effect.succeed("on" as const),
          GoogleRefused: ({ why }) =>
            Effect.succeed(
              why === "turned-off"
                ? ("off" as const)
                : why === "not-allowed"
                  ? ("on" as const)
                  : ("unknown" as const),
            ),
        }),
      ),
    { concurrency: "unbounded" },
  );

  return each.includes("off") ? "off" : each.includes("unknown") ? "unknown" : "on";
});

export const beforeAllowing = Effect.fn("google.beforeAllowing")(function* (
  account: string,
  permission: typeof Permission.Type,
) {
  if (permission !== "read_files" || (yield* stateOf(account)) !== "off") {
    return Option.none<BeforeAllowing>();
  }
  const page = yield* turnOnPage;

  if (yield* isOperator) {
    return Option.some<BeforeAllowing>({ asking: { kind: "google-drive", page, account } });
  }
  const operator = yield* operatorId;
  const who = (yield* nameOf(operator)) ?? unnamed;
  const lumkin = yield* (yield* OtherLumkins).find(operator);

  if (Option.isSome(lumkin)) {
    const name = (yield* memberName) ?? account;

    yield* lumkin.value.askInPrivate(
      `google-drive:${randomUUID()}`,
      { kind: "google-drive", page, neededBy: name },
      (words) => words.googleDriveNeeded({ name, page }),
    );
  }
  return Option.some<BeforeAllowing>({
    asking: { kind: "google-drive", page, account, askedOperator: true },
    result: `Google Drive is off for this Lumkin. ${who} runs it, and was just asked to turn it on. You're told once it's on, so tell the owner that, and carry on with anything that doesn't need it.`,
  });
});

const isOnResult = "Google Drive is on for this Lumkin now, so carry on with what needed it.";
const isOnForOthers = "Google Drive is on for everyone here now.";

const driveIsOn = [
  { kind: "google-drive" },
  (ask) => {
    const quiet = ask.kind === "google-drive" && ask.neededBy !== undefined;

    return { quiet, result: quiet ? isOnForOthers : isOnResult };
  },
] satisfies Parameters<typeof settleAsks>;

const checkDrive = Effect.gen(function* () {
  const waiting = (yield* allOpenAsks()).flatMap(({ ask }) =>
    ask.kind === "google-drive" && ask.account !== undefined ? [ask.account] : [],
  );
  const states = yield* Effect.forEach(new Set(waiting), stateOf);

  if (!states.includes("on")) {
    return;
  }
  const { id } = yield* Member;
  const { find } = yield* OtherLumkins;

  yield* settleAsks(...driveIsOn);
  yield* Effect.forEach(
    (yield* memberIds).filter((each) => each !== id),
    (each) =>
      Effect.flatMap(
        find(each),
        Option.match({
          onNone: () => Effect.void,
          onSome: (lumkin) => lumkin.settleAsks(...driveIsOn),
        }),
      ),
    { discard: true },
  );
}).pipe(Effect.withSpan("google.checkDrive"));

export const WatchDrive = Layer.effectDiscard(
  checkDrive.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Couldn't check whether Google Drive is on", cause),
    ),
    Effect.repeat(Schedule.spaced(checkedEvery)),
    Effect.forkScoped,
  ),
);
