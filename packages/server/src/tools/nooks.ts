import { toCodemodeIdentifier } from "@earendil-works/pi-codemode/declarations";
import { DateTime, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Content } from "@lumkin/api/content.ts";
import { Id } from "@lumkin/api/ids.ts";
import { NookScene } from "@lumkin/api/nooks.ts";
import { isOperator, nameOf, unnamed } from "#control/members.ts";
import { NookSetups } from "#external/nook-setups.ts";
import { McpServers } from "#mcp/servers.ts";
import { Member } from "#member/member.ts";
import { giveUpBuilding } from "#nooks/builds.ts";
import { build } from "#nooks/building.ts";
import { NookChanges, tellNookChanged, whoHas } from "#nooks/changes.ts";
import { NookDatabases } from "#nooks/databases.ts";
import {
  addNook,
  bringBackNook,
  deletedNooksOf,
  deleteNook as remove,
  letsThem,
  Level,
  type Nook,
  nooksNamed,
  nooksOpenTo,
  ownersNookName,
  updateNook,
} from "#nooks/nooks.ts";
import { dataBackThen, goBackTo } from "#nooks/publishing.ts";
import { shareNook } from "#nooks/sharing.ts";
import { versions } from "#nooks/versions.ts";
import { ownersZone } from "#settings.ts";
import { findSent } from "#thread/idempotency-keys.ts";
import { wordsIn } from "#thread/events.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const shortName = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(60));
const nookName = shortName.annotate({ description: "Its name, as they call it." });
const newName = shortName.annotate({ description: "What it's called from now on." });

const about = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
  description: "What it's for, in a few words.",
});

const scene = NookScene.annotate({
  description:
    "What Lumkin is doing in its picture: the closest to what the nook is for, or resting if none is close.",
});

const failed = (message: string) => new ToolFailed({ message });

const namesOf = (nooks: ReadonlyArray<Nook>) =>
  nooks.length === 0
    ? "They have no nooks."
    : `They have: ${nooks.map(ownersNookName).join(", ")}.`;

const theirNook = Effect.fnUntraced(function* (name: string) {
  const { id: memberId } = yield* Member;
  const [found, another] = yield* nooksNamed(memberId, name);

  if (found === undefined) {
    return yield* failed(
      `There's no nook called ${name}. ${namesOf(yield* nooksOpenTo(memberId))}`,
    );
  }
  if (another !== undefined) {
    const names = (yield* nooksNamed(memberId, name)).map(ownersNookName).join(", ");

    return yield* failed(`More than one nook is called ${name}: ${names}. Say whose.`);
  }
  return found;
});

const changeable = (nook: Nook) =>
  letsThem(nook, "change")
    ? Effect.succeed(nook)
    : failed(
        `${ownersNookName(nook)} can only be changed by its owner and whoever they let change it. What's in it is another matter.`,
      );

const ownNook = Effect.fnUntraced(function* (name: string) {
  const nook = yield* theirNook(name);

  return nook.level === "own"
    ? nook
    : yield* failed(`Only its owner can do that with ${ownersNookName(nook)}.`);
});

const namesInScripts = Effect.gen(function* () {
  const servers = yield* McpServers;

  return new Set((yield* servers.list).map(({ name }) => toCodemodeIdentifier(name)));
});

const Message = Schema.Struct({ seq: Schema.Int, content: Schema.fromJsonString(Content) });

const messagesHere = Effect.fnUntraced(function* (threadId: string, wanted: ReadonlyArray<number>) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Message,
    execute: (id) => sql`
      select seq, data -> 'content' as content from events
      where type = 'input' and data ->> 'automationId' is null
        and thread_id in (${id}, (
          select asked.thread_id from threads join events as asked on asked.id = threads.parent_event_id
          where threads.id = ${id}
        ))
        and (${sql.in("seq", wanted)} or seq = (
          select max(seq) from events
          where thread_id = ${id} and type = 'input' and data ->> 'automationId' is null
        ) or seq = (
          select asked.seq from threads join events as asked on asked.id = threads.parent_event_id
          where threads.id = ${id}
            and not exists (select 1 from events as said where said.thread_id = ${id} and said.type = 'input')
        ))
      order by seq
    `,
  });
  const found = yield* find(threadId);
  const missing = wanted.filter((seq) => !found.some((message) => message.seq === seq));

  if (missing.length > 0) {
    return yield* failed(`They sent no message with id ${missing.join(" or ")} here.`);
  }
  return found;
});

const NewNook = Schema.Struct({
  identifier: Schema.String.annotate({
    description: 'What scripts call it: a short English word in plain letters, like "recipes".',
  }),
  about,
  scene,
});

const nookFor = Effect.fnUntraced(function* (name: string, fresh: typeof NewNook.Type | undefined) {
  const { id: ownerId } = yield* Member;

  if (fresh === undefined) {
    return yield* changeable(yield* theirNook(name));
  }
  const [existing] = yield* nooksNamed(ownerId, name);

  if (existing?.level === "own" && existing.changedAt === null) {
    return existing;
  }
  const id = yield* addNook({ ownerId, name, ...fresh }, yield* namesInScripts).pipe(
    Effect.catchTag("CantNameNook", ({ why }) => failed(why)),
  );

  return { id, name };
});

const startedIn = (name: string, threadId: string) => ({
  content: text(
    `${name} is being worked on in thread ${threadId}. When it's done, or there's a question, that arrives here by itself, so don't wait for it or look.`,
  ),
  thread: threadId,
});

export const makeNook = makeTool({
  name: "nook__make",
  description: [
    "Has a nook made or changed, in a thread of its own.",
    "A nook is a small web page with its own SQLite database and a few functions written over it. The page, you and automations all call the same functions, so they always see the same data. The page has no network access. A nook can't read another nook's data, but your scripts can combine nooks with your other tools.",
    "It suits information that has a structure, that someone will add to or change over time, and that's easier to see or edit on a page than in a conversation. It doesn't suit what a reply, a note, a file or an automation already does well.",
    "A nook is something a person has to live with. Make one when they ask for something like it, and offer when you think it would help. If one they have fits, work with that instead of making another. Don't change a nook unless they asked.",
    "Returns at once. When it's ready, or there's a question, that arrives here. Pass on their answer with nook__make too.",
  ].join("\n\n"),
  parameters: Schema.Struct({
    nook: nookName,
    new: Schema.optionalKey(NewNook).annotate({
      description: "Only for a nook that doesn't exist yet. Leave it out to change one.",
    }),
    brief: Schema.Trim.check(Schema.isMinLength(1)).annotate({
      description:
        "What they want, and what you know that matters for it. Say what's wanted, not how to build it or how it should look, unless they said so.",
    }),
    messages: Schema.optionalKey(Schema.Array(Schema.Int)).annotate({
      description:
        "The ids of their earlier messages about it, from the <message> tags. These and the one you're answering are passed on word for word, with their files.",
    }),
    redesign: Schema.optionalKey(Schema.Boolean).annotate({
      description: "True only if they want it to look and work differently as a whole.",
    }),
  }),
  replay: "safe",
  run: ({ nook: name, new: fresh, brief, messages: wanted = [], redesign }, { threadId, callId }) =>
    Effect.gen(function* () {
      const before = Option.getOrUndefined(yield* findSent(callId));

      if (before !== undefined) {
        return startedIn(name, before.threadId);
      }
      const messages = yield* messagesHere(threadId, wanted);
      const last = messages.at(-1);

      if (last === undefined) {
        return yield* failed("Only a person's message can start this.");
      }
      const nook = yield* nookFor(name, fresh);

      const builtIn = yield* build({
        nookId: nook.id,
        from: { threadId, message: last.seq },
        brief,
        words: messages.map(({ content }) => wordsIn(content)).filter((said) => said !== ""),
        files: messages.flatMap(({ content }) =>
          content.filter((part) => part.type === "file" && "hash" in part),
        ),
        ...(redesign === undefined ? {} : { redesign }),
        key: callId,
      }).pipe(Effect.catchTag("NoModel", () => failed("No model is connected to make it with.")));

      return startedIn(nook.name, builtIn);
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});

export const update = makeTool({
  name: "nook__update",
  description:
    "Changes a nook's name, what it's for, its picture, or whether you keep its data up to date by yourself, only when they say so. Fill in only what they want changed. For what's on its page or what it does, use nook__make.",
  parameters: Schema.Struct({
    nook: nookName,
    name: Schema.optionalKey(newName),
    about: Schema.optionalKey(about),
    scene: Schema.optionalKey(scene),
    keep_updated: Schema.optionalKey(
      Schema.Trim.check(Schema.isMaxLength(500)).annotate({
        description:
          "What to keep up to date and from where, as they put it, or empty to stop. From then on you may change what's in it without asking each time, in automations too. If it should happen at set times or when something arrives, make an automation for that as well.",
      }),
    ),
  }),
  replay: "unsafe",
  run: ({ nook: called, name, about, scene, keep_updated: keepUpdated }) =>
    Effect.gen(function* () {
      const nook = yield* ownNook(called);

      if ([name, about, scene, keepUpdated].every((change) => change === undefined)) {
        return yield* failed("Say what to change about it.");
      }
      yield* updateNook(nook, {
        ...(name === undefined ? {} : { name }),
        ...(about === undefined ? {} : { about }),
        ...(scene === undefined ? {} : { scene }),
        ...(keepUpdated === undefined ? {} : { keepUpdated }),
      }).pipe(Effect.catchTag("CantNameNook", ({ why }) => failed(why)));
      yield* tellNookChanged(nook.id);

      const now = name ?? nook.name;

      return text(
        [
          ...(name === undefined
            ? []
            : [`${nook.name} is called ${name} now. Scripts still call it ${nook.identifier}.`]),
          ...(about === undefined ? [] : [`What ${now} is for is changed.`]),
          ...(scene === undefined ? [] : [`${now} has another picture.`]),
          ...(keepUpdated === undefined
            ? []
            : [
                keepUpdated === ""
                  ? `${now} isn't kept up to date by itself any more.`
                  : `${now} is yours to keep up to date: ${keepUpdated}`,
              ]),
        ].join("\n"),
      );
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});

const publishedVersions = Effect.fnUntraced(function* (nookId: string) {
  const { open } = yield* NookDatabases;

  return yield* Effect.provideService(versions(), SqlClient.SqlClient, yield* open(nookId));
}, Effect.scoped);

const counted = (count: number, what: string) => (count === 0 ? [] : [`${count} ${what}`]);

const sinceThen = Effect.fnUntraced(function* (nook: Nook, seq: number, zone: string) {
  const back = Option.getOrUndefined(yield* dataBackThen(nook.id, (yield* Member).id, seq));

  if (back === undefined) {
    return " No copy of its data from then.";
  }
  const changes = back.tables.flatMap(({ table, added, changed, removed }) => {
    const parts = [
      ...counted(added, "added"),
      ...counted(changed, "changed"),
      ...counted(removed, "removed"),
    ];

    return parts.length === 0 ? [] : [`${table}: ${parts.join(", ")}`];
  });

  return ` Its data from ${timeIn(zone, back.takenAt)} is kept. Since then, ${
    changes.length === 0 ? "nothing changed" : changes.join("; ")
  }.`;
});

const timeIn = (zone: string, time: number) =>
  DateTime.formatIsoZoned(DateTime.makeZonedUnsafe(time, { timeZone: zone })).slice(0, 16);

const listVersions = Effect.fnUntraced(function* (nook: Nook) {
  const { id: me } = yield* Member;
  const zone = yield* ownersZone;
  const lines = yield* Effect.forEach(
    yield* publishedVersions(nook.id),
    Effect.fnUntraced(function* ({ seq, summary, live, memberId, createdAt }) {
      const by = memberId === me ? "" : `, by ${(yield* nameOf(memberId)) ?? unnamed}`;
      const more = live === 1 ? " In use." : yield* sinceThen(nook, seq, zone);

      return `${seq}: ${summary} (${timeIn(zone, createdAt)}${by}).${more}`;
    }),
  );

  return text(lines.length === 0 ? `${nook.name} isn't made yet.` : lines.join("\n"));
});

const bringBack = Effect.fnUntraced(function* (name: string) {
  const { id: memberId } = yield* Member;
  const deleted = (yield* deletedNooksOf(memberId)).find(
    (nook) => nook.name.toLowerCase() === name.toLowerCase(),
  );

  if (deleted === undefined) {
    return false;
  }
  yield* bringBackNook(deleted, yield* namesInScripts).pipe(
    Effect.catchTag("CantNameNook", ({ why }) => failed(why)),
  );
  yield* tellNookChanged(deleted.id);

  return true;
});

export const goBack = makeTool({
  name: "nook__go_back",
  description:
    "Puts an earlier version of a nook back in use, when they ask. Without a version it lists them, and what changed in the data since each. Brings back a nook that was deleted in the last 30 days.",
  parameters: Schema.Struct({
    nook: nookName,
    version: Schema.optionalKey(Schema.Int),
    with_data: Schema.optionalKey(Schema.Boolean).annotate({
      description:
        "True to put its data back too, which undoes everything added since. Tell them what that is and have their yes first.",
    }),
  }),
  replay: "safe",
  run: ({ nook: name, version, with_data: withData = false }) =>
    Effect.gen(function* () {
      const { id: memberId } = yield* Member;
      const [existing] = yield* nooksNamed(memberId, name);

      const mayBeDeleted =
        existing === undefined || (existing.level !== "own" && version === undefined);

      if (mayBeDeleted && (yield* bringBack(name))) {
        return text(`${name} is back, with its data.`);
      }
      const nook = yield* theirNook(name);
      yield* changeable(nook);
      if (version === undefined) {
        return yield* listVersions(nook);
      }
      if (
        (yield* publishedVersions(nook.id)).some(({ seq, live }) => live === 1 && seq === version)
      ) {
        return text(`${nook.name} is on version ${version}.`);
      }
      yield* goBackTo(nook.id, memberId, version, { withData }).pipe(
        Effect.catchTag("CantGoBack", ({ why }) => failed(why)),
      );

      return text(
        `${nook.name} is on version ${version}${withData ? ", with its data from then" : ""}.`,
      );
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});

export const deleteNook = makeTool({
  name: "nook__delete",
  description:
    "Deletes a nook and its data, only when they ask. nook__go_back can bring it back for 30 days: tell them.",
  parameters: Schema.Struct({ nook: nookName }),
  replay: "safe",
  run: ({ nook: name }) =>
    Effect.gen(function* () {
      const { tell } = yield* NookChanges;
      const { id, isShared } = yield* ownNook(name);
      const memberIds = yield* whoHas(id);

      yield* remove(id);
      yield* giveUpBuilding(id);
      yield* tell({ nookId: id, memberIds });

      return text(
        `${name} is deleted. It can be brought back for 30 days${isShared ? ", but has to be shared again then" : ""}.`,
      );
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});

const canNow = {
  see: "can see what's in it",
  use: "can see and change what's in it",
  change: "can change what's in it and have the nook itself changed",
} satisfies Record<Level, string>;

const toldInGroup = Effect.fnUntraced(function* ({
  name,
  provider,
  unposted,
}: {
  readonly name: string;
  readonly provider: string;
  readonly unposted: boolean;
}) {
  if (!unposted) {
    return "They haven't been told about this change.";
  }
  if (yield* (yield* NookSetups).isDone(provider)) {
    return `It's being posted in ${name} now, with a way to open it.`;
  }
  return (yield* isOperator)
    ? `It isn't posted in ${name} yet: there's one thing to set up first, only once. You've sent them the steps in their own chat on that app, and it's posted in ${name} by itself once that's done.`
    : `It isn't posted in ${name} yet: whoever set up this Lumkin has one thing to set up first. You've asked them, and it's posted in ${name} by itself once that's done.`;
});

export const share = makeTool({
  name: "nook__share",
  description:
    "Shares one of their nooks with someone who has a Lumkin here, or with a group you're in, or stops. Only when they ask for exactly this: who, which nook, and how much. Sharing with a group for the first time also posts it there. If they haven't said how much, use is what people usually mean, so say what that lets them do.",
  parameters: Schema.Struct({
    nook: nookName,
    with: Schema.Trim.check(Schema.isMinLength(1)).annotate({
      description: "The person's or group's name.",
    }),
    level: Schema.Union([Level, Schema.Literal("")]).annotate({
      description:
        "see: look at it. use: also add to and change what's in it. change: also have the nook itself changed, for a person only. Empty: stop sharing it with them.",
    }),
  }),
  replay: "safe",
  run: ({ nook: name, with: person, level }) =>
    Effect.gen(function* () {
      const nook = yield* ownNook(name);
      const shared = yield* shareNook(nook, person, level === "" ? null : level).pipe(
        Effect.catchTag("CantShare", ({ why }) => failed(why)),
      );
      const { name: them } = shared;

      return text(
        level === ""
          ? `${nook.name} isn't shared with ${them} any more.`
          : shared.kind === "group"
            ? `Everyone in ${them} ${canNow[level]}, by opening it there or asking you. Those with a Lumkin here also have it among their nooks. ${yield* toldInGroup(shared)}`
            : `${them} ${canNow[level]}. It's among their nooks now, and their Lumkin can use it too. They haven't been told.`,
      );
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});
