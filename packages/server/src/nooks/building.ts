import { Data, DateTime, Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import type { Content } from "@lumkin/api/content.ts";
import { Member } from "#member/member.ts";
import { Models } from "#model/models.ts";
import { Wakeup } from "#thread/wakeup.ts";
import type { Effort } from "#model/model.ts";
import { addBuild, buildsOf, type Choice, refuseIfBuilding } from "./builds.ts";
import { NookDatabases } from "./databases.ts";
import { pageOf, startDraft } from "./draft.ts";
import { offerLook } from "./look.ts";
import { nooksOf, usableNook } from "./nooks.ts";
import { liveVersion } from "./versions.ts";

export class NoModel extends Data.TaggedError("NoModel") {}

const versionOf = Effect.fnUntraced(function* (nookId: string) {
  const { open } = yield* NookDatabases;

  return Option.getOrUndefined(
    yield* Effect.provideService(liveVersion(), SqlClient.SqlClient, yield* open(nookId)),
  );
}, Effect.scoped);

const Coloured = Schema.fromJsonString(Schema.Struct({ colour: Schema.String }));

const coloursBeside = Effect.fnUntraced(function* (nookId: string, ownerId: string) {
  const others = (yield* nooksOf(ownerId)).filter(({ id }) => id !== nookId);
  const colours = yield* Effect.forEach(others, ({ id }) =>
    Effect.map(versionOf(id), (version) =>
      Option.toArray(Schema.decodeUnknownOption(Coloured)(version?.files["look.json"])),
    ),
  );

  return colours.flat().map(({ colour }) => colour);
});

const choice = ({
  provider,
  name,
  effort,
}: Omit<Choice, "effort"> & { readonly effort?: Effort | undefined }): Choice => ({
  provider,
  name,
  ...(effort === undefined ? {} : { effort }),
});

const modelsFor = Effect.fnUntraced(function* (ambitious: boolean) {
  const { current, strongest } = yield* Models;
  const connected = Option.getOrUndefined(yield* current);

  if (connected === undefined) {
    return yield* new NoModel();
  }
  const everyday = choice(connected);
  const best = Option.getOrUndefined(Option.map(yield* strongest, choice));

  if (best === undefined || best.name === everyday.name) {
    return { model: everyday, otherModel: null };
  }
  return ambitious ? { model: best, otherModel: everyday } : { model: everyday, otherModel: best };
});

const listed = (title: string, lines: ReadonlyArray<string>) =>
  lines.length === 0 ? [] : [`${title}\n${lines.join("\n")}`];

const day = (time: number) => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(time));

export const startBuild = Effect.fn("nooks.startBuild")(function* ({
  nookId,
  from,
  brief,
  words,
  files = [],
  redesign = false,
}: {
  readonly nookId: string;
  readonly from: { readonly threadId: string; readonly message: number };
  readonly brief: string;
  readonly words: ReadonlyArray<string>;
  readonly files?: typeof Content.Type;
  readonly redesign?: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const member = yield* Member;
  const nook = yield* usableNook(nookId, member.id);

  yield* refuseIfBuilding(nookId);
  const live = yield* versionOf(nookId);
  const designs = live === undefined || redesign;
  const { model, otherModel } = yield* modelsFor(designs);
  const offer = designs ? yield* offerLook(yield* coloursBeside(nookId, member.id)) : null;
  const earlier = yield* buildsOf(nookId);
  const draft = live?.files ?? {};

  yield* startDraft(nookId, draft);
  const background = [
    ...listed(
      "What they said, word for word:",
      words.map((said) => `> ${said.replaceAll("\n", "\n> ")}`),
    ),
    [
      `Asked for in thread ${from.threadId}, message ${from.message}.`,
      ...(earlier.length === 0
        ? []
        : [
            `Built and changed before in ${earlier.map(({ threadId, createdAt }) => `thread ${threadId} (${day(createdAt)})`).join(", ")}.`,
          ]),
      "If something is missing from the brief or the notes, look there with history__query before asking.",
    ].join(" "),
    live === undefined
      ? `${nook.name} is new, so your draft is empty.`
      : `${nook.name} is in use. Your draft has its files: ${Object.keys(draft).join(", ")}.`,
    ...listed("Its notes.md:", draft["notes.md"] === undefined ? [] : [draft["notes.md"].trim()]),
    ...(offer === null ? [] : [`For look.json, choose from these: ${JSON.stringify(offer)}`]),
  ].join("\n\n");

  const threadId = yield* sql.withTransaction(
    Effect.andThen(
      refuseIfBuilding(nookId),
      addBuild(
        {
          nookId,
          name: nook.name,
          fromThreadId: from.threadId,
          model,
          otherModel,
          baseVersion: live?.seq ?? null,
          offer,
          designs,
          lookedAt: live === undefined ? null : pageOf(live.files),
        },
        { content: [{ type: "text", text: brief }, ...files], background },
      ),
    ),
  );
  yield* wake;

  return threadId;
});
