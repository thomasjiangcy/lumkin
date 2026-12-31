import { Context, Data, Effect, Layer, type Stream } from "effect";

import type { DocumentPermission } from "@lumkin/api/providers.ts";
import type { Account as ConnectedAccount, Paged } from "#connections/accounts.ts";

export class DocumentsFailed extends Data.TaggedError("DocumentsFailed")<{
  readonly message: string;
}> {}

export type Permission = typeof DocumentPermission.Type;

export const permissionWords: Record<Permission, string> = {
  read_files: "read files",
};

export type Account = ConnectedAccount<Permission>;

export const kinds = [
  "document",
  "spreadsheet",
  "presentation",
  "pdf",
  "image",
  "video",
  "audio",
  "folder",
] as const;

export type Kind = (typeof kinds)[number] | "other";

export interface Query {
  readonly text?: string | undefined;
  readonly name?: string | undefined;
  readonly kind?: Exclude<Kind, "other"> | undefined;
  readonly folder?: string | undefined;
  readonly sharedWithOwner?: boolean | undefined;
  readonly since?: number | undefined;
  readonly until?: number | undefined;
}

export interface Page {
  readonly query: Query;
  readonly limit: number;
  readonly after: string | undefined;
}

export interface About {
  readonly id: string;
  readonly name: string;
  readonly kind: Kind;
  readonly at: number;
  readonly owner: string | undefined;
  readonly link: string | undefined;
}

export interface Sheet {
  readonly name: string;
  readonly hidden: boolean;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly more: boolean;
}

export type Contents =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "sheets"; readonly sheets: ReadonlyArray<Sheet> }
  | { readonly kind: "unreadable"; readonly type: string };

export interface Comment {
  readonly from: string;
  readonly at: number;
  readonly about: string | undefined;
  readonly text: string;
  readonly resolved: boolean;
  readonly replies: ReadonlyArray<{
    readonly from: string;
    readonly at: number;
    readonly text: string;
  }>;
}

export interface File {
  readonly name: string;
  readonly type: string;
  readonly contents: Stream.Stream<Uint8Array, DocumentsFailed>;
}

export interface DocumentService {
  readonly accounts: Effect.Effect<ReadonlyArray<Account>>;
  readonly idIn: (link: string) => string | undefined;
  readonly search: (account: string, page: Page) => Effect.Effect<Paged<About>, DocumentsFailed>;
  readonly read: (
    account: string,
    id: string,
    range: string | undefined,
  ) => Effect.Effect<{ readonly about: About; readonly contents: Contents }, DocumentsFailed>;
  readonly comments: (
    account: string,
    id: string,
  ) => Effect.Effect<ReadonlyArray<Comment>, DocumentsFailed>;
  readonly file: (
    account: string,
    id: string,
    as: "pdf" | "office" | undefined,
  ) => Effect.Effect<File, DocumentsFailed>;
}

export class DocumentServices extends Context.Service<
  DocumentServices,
  ReadonlyArray<DocumentService>
>()("lumkin/DocumentServices") {
  static readonly layerFrom = <R>(
    ...services: ReadonlyArray<Effect.Effect<DocumentService, never, R>>
  ) => Layer.effect(DocumentServices, Effect.all(services));
}
