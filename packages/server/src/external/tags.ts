import type * as Markdown from "@effect/ui/html/Markdown";
import { Effect, Option, RegExp as Patterns } from "effect";

import { namesOf } from "#people.ts";
import { type Channel, type Message, readSaved, type Tag } from "./channel.ts";
import { withInlines } from "./format.ts";
import { recentMessages } from "./threads.ts";

const lookedThrough = 500;

const inOrder = (all: Iterable<string>) => [...all].toSorted((a, b) => b.length - a.length);

const anyOf = (all: Iterable<string>) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])(${inOrder(all).map(Patterns.escape).join("|")})(?![\\p{L}\\p{N}])`,
    "gu",
  );

const written = (name: string) => name.replaceAll(/[<>\s\p{C}]+/gu, " ").trim();

const heardIn = Effect.fnUntraced(function* (
  channel: Pick<Channel, "read">,
  externalThreadId: string,
) {
  const names = new Map<string, string>();

  for (const { received } of yield* recentMessages(externalThreadId, lookedThrough)) {
    const from =
      received === null ? undefined : Option.getOrUndefined(readSaved(channel, received))?.from;

    if (from?.is === "person" && written(from.name) !== "") {
      names.set(from.id, written(from.name));
    }
  }
  return names;
});

const originalOf = ({ repliesTo }: Message) =>
  repliesTo !== undefined && "message" in repliesTo ? repliesTo.message : undefined;

const tagsIn = (message: Message): ReadonlyArray<Tag> => {
  const original = originalOf(message);

  return [...(message.tags ?? []), ...(original === undefined ? [] : tagsIn(original))];
};

const naming = (names: ReadonlyMap<string, string>) => {
  const named = (message: Message): Message => {
    const known = new Map(
      (message.tags ?? []).flatMap(({ written, account }) => {
        const name = names.get(account);

        return name === undefined ? [] : [[written, `@${name}`] as const];
      }),
    );
    const original = originalOf(message);

    return {
      ...message,
      ...(known.size === 0
        ? {}
        : {
            text: message.text.replaceAll(anyOf(known.keys()), (tag) => known.get(tag) ?? tag),
          }),
      ...(original === undefined ? {} : { repliesTo: { message: named(original) } }),
    };
  };

  return named;
};

export const withNames = Effect.fn("external.withNames")(function* (
  channel: Channel,
  externalThreadId: string,
  messages: ReadonlyArray<Message>,
) {
  const accounts = messages.flatMap(tagsIn).map(({ account }) => account);

  if (accounts.length === 0) {
    return messages;
  }
  const elsewhere = yield* namesOf(channel.provider, accounts);
  const names = new Map([
    ...[...elsewhere].map(([account, name]) => [account, written(name)] as const),
    ...(yield* heardIn(channel, externalThreadId)),
  ]);

  return messages.map(naming(names));
});

export const withName = (channel: Channel, externalThreadId: string, message: Message) =>
  Effect.map(withNames(channel, externalThreadId, [message]), ([named]) => named ?? message);

export const tagsFor = Effect.fn("external.tagsFor")(function* (
  channel: Pick<Channel, "read">,
  externalThreadId: string,
  markdown: string,
) {
  if (!markdown.includes("@")) {
    return [];
  }
  const accounts = Map.groupBy(yield* heardIn(channel, externalThreadId), ([, name]) => name);

  return [...accounts].flatMap(([name, [only, ...others]]): ReadonlyArray<Tag> =>
    only !== undefined && others.length === 0 && markdown.includes(`@${name}`)
      ? [{ written: `@${name}`, account: only[0] }]
      : [],
  );
});

export const drawTags = (
  nodes: ReadonlyArray<Markdown.Block>,
  tags: ReadonlyArray<Tag>,
  draw: (tag: Tag) => Markdown.Inline,
) => {
  if (tags.length === 0) {
    return nodes;
  }
  const tagged = new Map(tags.map((tag) => [tag.written, tag]));
  const written = anyOf(tagged.keys());

  const inlines = (content: ReadonlyArray<Markdown.Inline>): ReadonlyArray<Markdown.Inline> =>
    content.flatMap((node) => {
      if (node._tag === "Text") {
        return node.value.split(written).flatMap((piece): ReadonlyArray<Markdown.Inline> => {
          const tag = tagged.get(piece);

          return tag !== undefined ? [draw(tag)] : piece === "" ? [] : [{ ...node, value: piece }];
        });
      }
      return "content" in node && node._tag !== "Link"
        ? [{ ...node, content: inlines(node.content) }]
        : [node];
    });

  return withInlines(nodes, inlines);
};
