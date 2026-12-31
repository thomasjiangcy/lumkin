import { Context, Data, type Duration, Effect, Layer, Option, Stream } from "effect";

import type { Dimensions, Origin } from "@lumkin/api/content.ts";
import type { Poll } from "@lumkin/api/events.ts";
import type { Connected } from "@lumkin/api/providers.ts";
import type { Words } from "@lumkin/words/en.ts";
import type { Preview } from "#files/preview.ts";
import type { FileError } from "#files/store.ts";
import type { Card } from "./card.ts";
import type { Letter } from "./letters.ts";
import type { Audience } from "./threads.ts";

export interface Sender {
  readonly id: string;
  readonly name: string;
  readonly is: "person" | "bot" | "lumkin";
}

export interface SentFile {
  readonly ref: Origin["ref"];
  readonly mediaType: string;
  readonly size?: number;
  readonly name?: string;
  readonly seconds?: number;
  readonly recorded?: true;
  readonly dimensions?: typeof Dimensions.Type;
}

export interface Gathering {
  readonly name: string;
  readonly description?: string;
  readonly place?: string;
  readonly from?: number;
  readonly to?: number;
  readonly cancelled: boolean;
}

export type Asked =
  | ({ readonly kind: "poll" } & typeof Poll.Type)
  | ({ readonly kind: "event" } & Gathering);

export interface Enclosed {
  readonly described?: string;
  readonly asked?: Asked;
  readonly file?: SentFile;
}

export interface Tag {
  readonly written: string;
  readonly account: string;
}

export interface Message {
  readonly id: string;
  readonly payload: unknown;
  readonly from?: Sender;
  readonly sentAt?: number;
  readonly editedAt?: number;
  readonly text: string;
  readonly enclosed?: Enclosed;
  readonly tagsLumkin: boolean;
  readonly tags?: ReadonlyArray<Tag>;
  readonly forwardedFrom?: string;
  readonly repliesTo?: { readonly message: Message } | { readonly elsewhere: string };
  readonly quote?: string;
}

export interface ExternalThread {
  readonly id: string;
  readonly audience: Audience;
  readonly name?: string;
  readonly formerly?: string;
}

export interface Arrival {
  readonly kind: "message";
  readonly id: string;
  readonly external: ExternalThread;
  readonly message: Message;
}

export interface Edit {
  readonly kind: "edit";
  readonly external: ExternalThread;
  readonly message: Message;
}

export type Responded =
  | { readonly kind: "reaction"; readonly reaction?: string }
  | { readonly kind: "votes"; readonly options: ReadonlyArray<string> }
  | {
      readonly kind: "attendance";
      readonly attends: "going" | "maybe" | "not-going";
      readonly guests: number;
    };

export interface Response {
  readonly kind: "response";
  readonly id: string;
  readonly external: ExternalThread;
  readonly by: Omit<Sender, "is">;
  readonly at?: number;
  readonly to: string;
  readonly response: Responded;
}

export interface PollVote extends Pick<Response, "id" | "by" | "at" | "response"> {
  readonly kind: "poll-vote";
  readonly pollId: string;
}

export interface Deletion {
  readonly kind: "deleted";
  readonly external: ExternalThread;
  readonly by: string;
  readonly byAdmin: boolean;
  readonly messageId: string;
}

export interface SharedHistory {
  readonly kind: "shared-history";
  readonly external: ExternalThread;
  readonly messages: ReadonlyArray<Message>;
}

export type Arrived =
  | Arrival
  | Edit
  | Response
  | PollVote
  | Deletion
  | SharedHistory
  | {
      readonly kind: "press";
      readonly id: string;
      readonly by: string;
      readonly button?: string;
    }
  | {
      readonly kind: "code";
      readonly externalId: string;
      readonly by: Omit<Sender, "is">;
      readonly code: string;
    }
  | {
      readonly kind: "added";
      readonly external: Omit<ExternalThread, "audience">;
      readonly by: string;
      readonly broadcast: boolean;
    }
  | {
      readonly kind: "blocked";
      readonly externalId: string;
      readonly by: string;
      readonly blocked: boolean;
    };

export class ChannelFailed extends Data.TaggedError("ChannelFailed")<{
  readonly why: "unavailable" | "refused" | "gone" | "disconnected";
  readonly retryAfter?: Duration.Duration;
}> {}

export interface Question {
  readonly externalId: string;
  readonly id: string;
  readonly payload: unknown;
}

export interface Destination {
  readonly externalId: string;
  readonly key?: string | undefined;
  readonly question?: Question;
}

export interface LinkedNook {
  readonly name: string;
  readonly opens: string;
  readonly url: string;
}

export interface Manner {
  readonly previews: boolean;
  readonly silent: boolean;
  readonly nooks: ReadonlyArray<LinkedNook>;
  readonly tags: ReadonlyArray<Tag>;
}

export type SendPart = (to: Destination, whenRefused: Card) => Effect.Effect<string, ChannelFailed>;

export interface Drawing {
  readonly looks: string;
  readonly send: (to: Destination) => Effect.Effect<string, ChannelFailed>;
  readonly redraw: (externalId: string, id: string) => Effect.Effect<string, ChannelFailed>;
}

export interface Outgoing {
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly contents: Stream.Stream<Uint8Array, FileError>;
  readonly original: boolean;
  readonly preview: Effect.Effect<Option.Option<Preview>>;
}

export interface SentPoll {
  readonly externalId: string;
  readonly pollId?: string;
}

export interface NookSetup {
  readonly isDone: (origin: string) => Effect.Effect<boolean, ChannelFailed>;
  readonly steps: (words: Words, origin: string, askedBy: string | null) => Card;
  readonly done: (words: Words) => Card;
}

export interface Channel {
  readonly provider: string;
  readonly name: string;
  readonly handle: string;
  readonly connection: { readonly connected: typeof Connected.Type; readonly result: string };
  readonly listen: (
    take: (arrived: ReadonlyArray<Arrived>) => Effect.Effect<void>,
  ) => Effect.Effect<never>;
  readonly read: (payload: unknown) => Option.Option<Message>;
  readonly reply: (externalId: string, text: string) => Effect.Effect<void, ChannelFailed>;
  readonly acknowledge: (press: string, text?: string) => Effect.Effect<void, ChannelFailed>;
  readonly leave: (externalId: string) => Effect.Effect<void, ChannelFailed>;
  readonly isInGroup: (
    externalId: string,
    account: string,
  ) => Effect.Effect<boolean, ChannelFailed>;
  readonly sendsSilently: boolean;
  readonly parts: (markdown: string, manner: Manner) => ReadonlyArray<SendPart>;
  readonly sendCard: (to: Destination, card: Card) => Effect.Effect<string, ChannelFailed>;
  readonly redrawCard: (
    externalId: string,
    id: string,
    card: Card,
  ) => Effect.Effect<string, ChannelFailed>;
  readonly drawLetter: (letter: Letter) => ReadonlyArray<Drawing>;
  readonly sendFile: (
    to: Destination,
    file: Outgoing,
    link: Effect.Effect<Card>,
  ) => Effect.Effect<string, ChannelFailed>;
  readonly react: (
    to: Question,
    reaction: string,
    key?: string,
  ) => Effect.Effect<void, ChannelFailed>;
  readonly optionKey: (option: string, index: number) => string;
  readonly sendPoll: (
    to: Destination,
    poll: typeof Poll.Type,
  ) => Effect.Effect<SentPoll, ChannelFailed>;
  readonly showTyping: (externalId: string) => Effect.Effect<never>;
  readonly nookSetup?: NookSetup;
}

export type Connection = Stream.Stream<Option.Option<Channel>>;

export class Channels extends Context.Service<Channels, ReadonlyArray<Connection>>()(
  "lumkin/external/Channels",
) {
  static readonly layerFrom = <R>(
    ...channels: ReadonlyArray<Effect.Effect<Connection, never, R>>
  ) => Layer.effect(Channels, Effect.all(channels));
}

export const connectedNow = (channels: ReadonlyArray<Connection>) =>
  Effect.map(Effect.forEach(channels, Stream.runHead), (all) =>
    all.flatMap((each) => Option.toArray(Option.flatten(each))),
  );

export const readSaved = ({ read }: Pick<Channel, "read">, saved: string) =>
  read(JSON.parse(saved));
