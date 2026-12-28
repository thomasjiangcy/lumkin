import { toCodemodeIdentifier } from "@earendil-works/pi-codemode/declarations";
import { DateTime, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Content } from "@lumkin/api/content.ts";
import { Id } from "@lumkin/api/ids.ts";
import { McpServers } from "#mcp/servers.ts";
import { Member } from "#member/member.ts";
import { giveUpBuilding } from "#nooks/builds.ts";
import { build } from "#nooks/building.ts";
import { NookDatabases } from "#nooks/databases.ts";
import {
  addNook,
  bringBackNook,
  deletedNooksOf,
  deleteNook as remove,
  keepNookUpdated,
  type Nook,
  nookNamed,
  nooksOf,
} from "#nooks/nooks.ts";
import { dataBackThen, goBackTo } from "#nooks/publishing.ts";
import { scenes } from "#nooks/scenes.ts";
import { versions } from "#nooks/versions.ts";
import { ownersZone } from "#settings.ts";
import { findSent } from "#thread/idempotency-keys.ts";
import { wordsIn } from "#thread/events.ts";
import { Updates } from "#updates.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const nookName = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(60)).annotate({
  description: "Its name, as they call it.",
});

const failed = (message: string) => new ToolFailed({ message });

const namesOf = (nooks: ReadonlyArray<Nook>) =>
  nooks.length === 0
    ? "They have no nooks."
    : `They have: ${nooks.map(({ name }) => name).join(", ")}.`;

const theirNook = Effect.fnUntraced(function* (name: string) {
  const { id: memberId } = yield* Member;
  const found = Option.getOrUndefined(yield* nookNamed(memberId, name));

  return (
    found ?? (yield* failed(`There's no nook called ${name}. ${namesOf(yield* nooksOf(memberId))}`))
  );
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
  about: Schema.String.annotate({ description: "What it's for, in a few words." }),
  scene: Schema.Literals(scenes).annotate({
    description:
      "What Lumkin is doing in its picture: the closest to what the nook is for, or resting if none is close.",
  }),
});

const nookFor = Effect.fnUntraced(function* (name: string, fresh: typeof NewNook.Type | undefined) {
  const { id: ownerId } = yield* Member;

  if (fresh === undefined) {
    return yield* theirNook(name);
  }
  const existing = Option.getOrUndefined(yield* nookNamed(ownerId, name));

  if (existing !== undefined && existing.changedAt === null) {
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

export const keepUpdated = makeTool({
  name: "nook__keep_updated",
  description:
    "Records that they want you to keep a nook's data up to date by yourself, or that they no longer do. Only when they say so. From then on you may change what's in it without asking each time, in automations too. If it should happen at set times or when something arrives, make an automation for that as well.",
  parameters: Schema.Struct({
    nook: nookName,
    what: Schema.Trim.check(Schema.isMaxLength(500)).annotate({
      description:
        "What to keep up to date and from where, as they put it. Leave it empty to stop.",
    }),
  }),
  replay: "safe",
  run: ({ nook: name, what }) =>
    Effect.gen(function* () {
      const nook = yield* theirNook(name);

      yield* keepNookUpdated(nook.id, what);

      return text(
        what === ""
          ? `${nook.name} isn't kept up to date by itself any more.`
          : `${nook.name} is yours to keep up to date: ${what}`,
      );
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});

const publishedVersions = Effect.fnUntraced(function* (nookId: string) {
  const { open } = yield* NookDatabases;

  return yield* Effect.provideService(versions(), SqlClient.SqlClient, yield* open(nookId));
}, Effect.scoped);

const counted = (count: number, what: string) => (count === 0 ? [] : [`${count} ${what}`]);

const sinceThen = Effect.fnUntraced(function* (nook: Nook, seq: number, zone: string) {
  const back = Option.getOrUndefined(yield* dataBackThen(nook.id, nook.ownerId, seq));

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
  const zone = yield* ownersZone;
  const lines = yield* Effect.forEach(
    yield* publishedVersions(nook.id),
    ({ seq, summary, live, createdAt }) =>
      Effect.map(
        live === 1 ? Effect.succeed(" In use.") : sinceThen(nook, seq, zone),
        (more) => `${seq}: ${summary} (${timeIn(zone, createdAt)}).${more}`,
      ),
  );

  return text(lines.length === 0 ? `${nook.name} isn't made yet.` : lines.join("\n"));
});

const bringBack = Effect.fnUntraced(function* (name: string) {
  const { id: memberId } = yield* Member;
  const { send } = yield* Updates;
  const deleted = (yield* deletedNooksOf(memberId)).find(
    (nook) => nook.name.toLowerCase() === name.toLowerCase(),
  );

  if (deleted === undefined) {
    return yield* theirNook(name);
  }
  yield* bringBackNook(deleted, yield* namesInScripts).pipe(
    Effect.catchTag("CantNameNook", ({ why }) => failed(why)),
  );
  yield* send({ type: "nook-changed", nookId: deleted.id });

  return undefined;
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
      const existing = Option.getOrUndefined(yield* nookNamed(memberId, name));
      const nook = existing ?? (yield* bringBack(name));

      if (nook === undefined) {
        return text(`${name} is back, with its data.`);
      }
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
      const { send } = yield* Updates;
      const { id } = yield* theirNook(name);

      yield* remove(id);
      yield* giveUpBuilding(id);
      yield* send({ type: "nook-changed", nookId: id });

      return text(`${name} is deleted. It can be brought back for 30 days.`);
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});
