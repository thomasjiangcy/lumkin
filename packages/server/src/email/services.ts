import { Context, Data, Effect, Layer } from "effect";

import type { EmailToSend } from "@lumkin/api/held.ts";
import type { EmailPermission } from "@lumkin/api/providers.ts";
import type { Outcome } from "#held/actions.ts";

export class EmailFailed extends Data.TaggedError("EmailFailed")<{ readonly message: string }> {}

export type Permission = typeof EmailPermission.Type;

export const permissionWords: Record<Permission, string> = {
  read_email: "read email",
  write_drafts: "write drafts",
  organize_email: "archive email and mark it as read",
};

export interface Account {
  readonly account: string;
  readonly permissions: ReadonlyArray<Permission>;
}

export interface Page {
  readonly query: Query;
  readonly limit: number;
  readonly after: string | undefined;
}

export interface Query {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly subject?: string | undefined;
  readonly text?: string | undefined;
  readonly since?: number | undefined;
  readonly until?: number | undefined;
  readonly unread?: boolean | undefined;
  readonly inInbox?: boolean | undefined;
  readonly hasAttachments?: boolean | undefined;
}

export interface Paged<A> {
  readonly found: ReadonlyArray<A>;
  readonly next: string | undefined;
  readonly hidden: number;
}

export interface FoundThread {
  readonly id: string;
  readonly subject: string;
  readonly from: string;
  readonly at: number;
  readonly snippet: string;
  readonly messages: number;
  readonly unread: boolean;
}

export interface Attachment {
  readonly id: string;
  readonly name: string;
  readonly type: string;
}

export interface File {
  readonly name: string;
  readonly type: string;
  readonly contents: Uint8Array;
}

export interface Message {
  readonly id: string;
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
  readonly at: number;
  readonly subject: string;
  readonly text: string;
  readonly attachments: ReadonlyArray<Attachment>;
}

export interface Draft {
  readonly id: string;
  readonly to: ReadonlyArray<string>;
  readonly subject: string;
  readonly text: string;
  readonly at: number;
}

export interface Written {
  readonly to?: ReadonlyArray<string> | undefined;
  readonly cc?: ReadonlyArray<string> | undefined;
  readonly bcc?: ReadonlyArray<string> | undefined;
  readonly subject?: string | undefined;
  readonly text?: string | undefined;
}

export interface Saved {
  readonly id: string;
  readonly link: string | undefined;
}

export interface Answered {
  readonly choice: string;
  readonly resume: string;
}

export interface EmailService {
  readonly accounts: Effect.Effect<ReadonlyArray<Account>>;
  readonly search: (account: string, page: Page) => Effect.Effect<Paged<FoundThread>, EmailFailed>;
  readonly read: (
    account: string,
    thread: string,
  ) => Effect.Effect<ReadonlyArray<Message>, EmailFailed>;
  readonly attachment: (account: string, id: string) => Effect.Effect<File, EmailFailed>;
  readonly drafts: (account: string, page: Page) => Effect.Effect<Paged<Draft>, EmailFailed>;
  readonly createDraft: (
    account: string,
    written: Written,
    replyTo: string | undefined,
  ) => Effect.Effect<Saved, EmailFailed>;
  readonly updateDraft: (
    account: string,
    draft: string,
    written: Written,
  ) => Effect.Effect<Saved, EmailFailed>;
  readonly send: (
    email: typeof EmailToSend.Type,
    answered: Answered | undefined,
  ) => Effect.Effect<Outcome>;
  readonly update: (
    account: string,
    thread: string,
    change: { readonly unread: boolean | undefined; readonly archived: boolean | undefined },
  ) => Effect.Effect<void, EmailFailed>;
}

export class EmailServices extends Context.Service<EmailServices, ReadonlyArray<EmailService>>()(
  "lumkin/EmailServices",
) {
  static readonly layerFrom = <R>(
    ...services: ReadonlyArray<Effect.Effect<EmailService, never, R>>
  ) => Layer.effect(EmailServices, Effect.all(services));
}
