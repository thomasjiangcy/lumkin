import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import type { Content, Origin } from "@lumkin/api/content.ts";
import type { RepliedTo } from "@lumkin/api/events.ts";
import { largeFile } from "#files/sources.ts";
import { MaxUploadBytes, upload } from "#files/uploads.ts";
import { personFor } from "#people.ts";
import { stopThread } from "#thread/stops.ts";
import { sendMessage } from "#thread/threads.ts";
import {
  type Arrival,
  type Channel,
  type ExternalThread,
  type Message,
  readSaved,
  type Sender,
} from "./channel.ts";
import { tellCorrections } from "./corrections.ts";
import { readGroupSettings, takeOverSettings } from "./group-settings.ts";
import { addressesLumkin, isFromPerson, isReadable, said } from "./said.ts";
import {
  findThread,
  nameGroup,
  receivedAs,
  recordedAs,
  recordReceived,
  takeOverWorkspace,
  threadFor,
  unpassed,
  wasPassed,
  wasRecorded,
} from "./threads.ts";

type Linked = { readonly id: string; readonly threadId: string };

const contentOf = Effect.fn("external.content")(function* (
  channel: Channel,
  message: Message,
  download = true,
) {
  const file = message.enclosed?.file;

  if (file === undefined) {
    return [{ type: "text" as const, text: said(message) }];
  }
  const { ref, mediaType, size, ...about } = file;
  const origin: Origin = { source: channel.provider, ref };
  const largest = yield* MaxUploadBytes;
  const missing = {
    type: "file" as const,
    mediaType,
    ...(size === undefined ? {} : { size }),
    ...about,
    ...(size !== undefined && size > largest ? { overLimit: largest } : {}),
    origin,
  };
  const part =
    !download || (size !== undefined && size > largeFile)
      ? missing
      : yield* channel.download(file).pipe(
          Effect.flatMap((contents) => upload(contents, mediaType)),
          Effect.map((stored) => ({ type: "file" as const, ...stored, ...about, origin })),
          Effect.catchTag("SourceNeedsSetup", () => Effect.succeed(missing)),
          Effect.catch((error) =>
            Effect.as(
              Effect.logWarning(`Couldn't download a file from ${channel.name}`, error._tag),
              missing,
            ),
          ),
        );

  return [
    ...(message.text === "" ? [] : [{ type: "text" as const, text: message.text }]),
    part,
  ] satisfies Content;
});

const longestStart = 300;

const startOf = (text: string) => {
  const characters = Array.from(text);

  return characters.length > longestStart ? `${characters.slice(0, longestStart).join("")}…` : text;
};

const whatItRepliesTo = Effect.fn("external.whatItRepliesTo")(function* (
  externalThreadId: string,
  { repliesTo, quote }: Message,
) {
  const quoted = quote === undefined ? {} : { quote };

  if (repliesTo === undefined) {
    return undefined;
  }
  if ("elsewhere" in repliesTo) {
    return { from: repliesTo.elsewhere, ...quoted } satisfies typeof RepliedTo.Type;
  }
  const original = repliesTo.message;
  const fromLumkin = original.from?.is === "lumkin";
  const known = Option.getOrUndefined(yield* recordedAs(externalThreadId, original.id));
  const text = fromLumkin && !isReadable(original) ? known?.said : said(original);

  return {
    ...(known?.queueId ? { queueId: known.queueId } : {}),
    ...(known?.eventId ? { eventId: known.eventId } : {}),
    ...(fromLumkin ? {} : { from: original.from?.name ?? "unknown" }),
    ...(quote !== undefined ? quoted : text ? { text: startOf(text) } : {}),
  } satisfies typeof RepliedTo.Type;
});

const put = Effect.fnUntraced(function* (
  channel: Channel,
  { id, threadId }: Linked,
  from: Sender,
  message: Message,
  content: Content,
  idempotencyKey?: string,
) {
  const { id: queueId } = yield* sendMessage(
    threadId,
    yield* personFor(channel.provider, from.id, from.name),
    content,
    {
      idempotencyKey,
      forwardedFrom: message.forwardedFrom,
      receivedAt: message.sentAt,
      repliedTo: yield* whatItRepliesTo(id, message),
    },
  );

  yield* recordReceived({
    externalThreadId: id,
    externalId: message.id,
    queueId,
    payload: message.payload,
  });
});

const keyOf = (channel: Channel, arrivalId: string) => `${channel.provider}:${arrivalId}`;

export const received = Effect.fn("external.received")(function* (
  channel: Channel,
  { id, external, message }: Arrival,
) {
  const sql = yield* SqlClient.SqlClient;
  const { from } = message;

  if (from === undefined) {
    return;
  }
  const content = yield* contentOf(channel, message);

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const linked = yield* threadFor(channel.provider, external.id, "private");

      yield* tellCorrections(channel, linked);
      yield* put(channel, linked, from, message, content, keyOf(channel, id));
    }),
  );
});

const groupThread = Effect.fn("external.groupThread")(function* (
  provider: string,
  { id, formerly }: ExternalThread,
) {
  const before = formerly === undefined ? Option.none() : yield* findThread(provider, formerly);

  if (Option.isNone(before)) {
    return yield* findThread(provider, id);
  }
  const upgraded = yield* threadFor(provider, id, "shared");

  yield* takeOverWorkspace(before.value.id, upgraded.id);
  yield* takeOverSettings(before.value.id, upgraded.id);

  return Option.some(upgraded);
});

const onlyStop = ({ handle }: Channel, { text, enclosed }: Message) =>
  enclosed === undefined &&
  /^[\s,:]*stop[\s.!]*$/.test(text.toLowerCase().replace(handle.toLowerCase(), ""));

export const stopped = Effect.fn("external.stopped")(function* (
  channel: Channel,
  { external, message }: Arrival,
) {
  if (!onlyStop(channel, message)) {
    return false;
  }
  const linked = yield* findThread(channel.provider, external.id);

  if (Option.isNone(linked)) {
    return false;
  }
  const { id: externalThreadId, threadId } = linked.value;

  if (
    external.audience === "shared" &&
    !addressesLumkin(message) &&
    !(yield* readGroupSettings(externalThreadId))["group.ambient_mode"]
  ) {
    return false;
  }
  const { id: externalId, payload } = message;

  if (yield* wasRecorded(externalThreadId, externalId, payload)) {
    return true;
  }
  const wasWorking = yield* stopThread(threadId);

  if (wasWorking) {
    yield* recordReceived({ externalThreadId, externalId, payload });
  }
  return wasWorking;
});

const withOriginal = Effect.fnUntraced(function* (
  channel: Channel,
  externalThreadId: string,
  message: Message,
) {
  const { repliesTo } = message;

  if (
    repliesTo === undefined ||
    !("message" in repliesTo) ||
    repliesTo.message.from !== undefined
  ) {
    return message;
  }
  const saved = yield* receivedAs(externalThreadId, repliesTo.message.id);
  const original = Option.flatMap(saved, ({ payload }) => readSaved(channel, payload));

  return Option.match(original, {
    onNone: () => message,
    onSome: (original): Message => ({ ...message, repliesTo: { message: original } }),
  });
});

const passedBefore = 10;

export const passOn = Effect.fn("external.passOn")(function* (
  channel: Channel,
  group: Linked,
  received: Message,
  arrived: { readonly id: string } | { readonly seq: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const message = yield* withOriginal(channel, group.id, received);
  const { from, repliesTo } = message;

  if (from === undefined) {
    return;
  }
  const content = yield* contentOf(channel, message);

  yield* sql.withTransaction(
    Effect.gen(function* () {
      if ("seq" in arrived && (yield* wasPassed(group.id, message.id))) {
        return;
      }
      yield* tellCorrections(channel, group);

      const upTo = "seq" in arrived ? arrived.seq : undefined;
      const before = (yield* unpassed(group.id, passedBefore, upTo))
        .flatMap(({ payload }) => Option.toArray(readSaved(channel, payload)))
        .filter((earlier) => earlier.id !== message.id);
      const original =
        repliesTo !== undefined && "message" in repliesTo ? repliesTo.message : undefined;
      const isNew =
        original !== undefined &&
        original.from?.is !== "lumkin" &&
        !before.some(({ id }) => id === original.id) &&
        !(yield* wasPassed(group.id, original.id));

      for (const earlier of isNew ? [original, ...before] : before) {
        if (earlier.from !== undefined) {
          yield* put(
            channel,
            group,
            earlier.from,
            earlier,
            yield* contentOf(channel, earlier, false),
          );
        }
      }
      yield* put(
        channel,
        group,
        from,
        message,
        content,
        "id" in arrived ? keyOf(channel, arrived.id) : undefined,
      );
    }),
  );
});

export type Overheard = {
  readonly channel: Channel;
  readonly group: Linked;
  readonly messageId: string;
};

export const receivedInGroup = Effect.fn("external.receivedInGroup")(function* (
  channel: Channel,
  { id, external, message }: Arrival,
) {
  const linked = yield* groupThread(channel.provider, external);

  if (Option.isNone(linked)) {
    return Option.none<Overheard>();
  }
  const group = linked.value;

  if (external.name !== undefined) {
    yield* nameGroup(group.id, external.name);
  }
  if (addressesLumkin(message)) {
    yield* passOn(channel, group, message, { id });

    return Option.none<Overheard>();
  }
  yield* recordReceived({
    externalThreadId: group.id,
    externalId: message.id,
    payload: message.payload,
  });

  return isFromPerson(message) && isReadable(message)
    ? Option.some<Overheard>({ channel, group, messageId: message.id })
    : Option.none<Overheard>();
});
