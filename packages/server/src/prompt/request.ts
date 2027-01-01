import type { Content } from "@lumkin/api/content.ts";
import type {
  Arrivals,
  ModelResponded,
  NookResult,
  Said,
  ScriptFailed,
  BrowserReturned,
  Sent,
} from "@lumkin/api/events.ts";
import type { NotesFound, PinnedNotes as Pinned } from "#notes/found.ts";
import type { Sections } from "./sections.ts";
import type { notRun } from "./texts.ts";
import type { Told } from "./told.ts";

export interface Request {
  readonly system: Sections;
  readonly hasWorkspace: boolean;
  readonly entries: ReadonlyArray<Entry>;
}

export type Entry =
  | Summary
  | Recent
  | Refused
  | Message
  | PinnedNotes
  | Notes
  | Reply
  | ToolResults
  | LateResult
  | Answer
  | SentByLumkin
  | FailedRun
  | FailedScript
  | ReturnedBrowser
  | FromNook
  | Reaction
  | Stopped
  | Changes
  | SideThread
  | Ask;

export interface Summary {
  readonly kind: "summary";
  readonly text: string;
}

export interface Recent {
  readonly kind: "recent";
  readonly timeZone: string;
  readonly recent: ReadonlyArray<typeof Said.Type>;
}

export interface Refused {
  readonly kind: "refused";
  readonly used: ReadonlyArray<string>;
}

export interface Message {
  readonly kind: "message";
  readonly id: number;
  readonly at: number;
  readonly timeZone: string;
  readonly guest?: { readonly id: string; readonly name: string };
  readonly automationId?: string | undefined;
  readonly forwardedFrom?: string | undefined;
  readonly repliedTo?: RepliedTo | undefined;
  readonly corrects?: { readonly id: number | undefined } | undefined;
  readonly content: typeof Content.Type;
  readonly recent?: ReadonlyArray<typeof Said.Type> | undefined;
  readonly arrivals?: typeof Arrivals.Type | undefined;
  readonly background?: string | undefined;
  readonly whileWorking?: boolean | undefined;
}

export interface RepliedTo {
  readonly which?: Earlier | undefined;
  readonly from?: string | undefined;
  readonly text?: string | undefined;
  readonly quote?: string | undefined;
}

export interface PinnedNotes {
  readonly kind: "pinned-notes";
  readonly notes: Pinned["notes"];
}

export interface Notes {
  readonly kind: "notes";
  readonly notes: NotesFound["added"];
}

export interface Reply {
  readonly kind: "reply";
  readonly content: (typeof ModelResponded.Type)["content"];
}

export interface ToolResult {
  readonly id: string;
  readonly name: string;
  readonly outcome:
    | { readonly content: typeof Content.Type; readonly isError: boolean }
    | keyof typeof notRun
    | "running";
}

export interface ToolResults {
  readonly kind: "tool-results";
  readonly results: ReadonlyArray<ToolResult>;
}

export interface LateResult {
  readonly kind: "late-result";
  readonly id: string;
  readonly name: string | undefined;
  readonly content: typeof Content.Type;
}

export interface Answer {
  readonly kind: "answer";
  readonly card: string;
  readonly result?: string | undefined;
}

export interface SentByLumkin {
  readonly kind: "sent";
  readonly sent: typeof Sent.Type;
}

export interface FailedRun {
  readonly kind: "failed-run";
  readonly automationId: string;
  readonly name: string;
}

export interface FailedScript {
  readonly kind: "failed-script";
  readonly script: typeof ScriptFailed.Type;
}

export interface ReturnedBrowser {
  readonly kind: "returned-browser";
  readonly page: (typeof BrowserReturned.Type)["page"];
}

export interface FromNook {
  readonly kind: "nook-result";
  readonly result: typeof NookResult.Type;
}

export interface Reaction {
  readonly kind: "reaction";
  readonly at: number;
  readonly timeZone: string;
  readonly guest?: { readonly id: string; readonly name: string };
  readonly to: RepliedTo;
  readonly reaction?: string | undefined;
}

export interface Stopped {
  readonly kind: "stopped";
}

export interface Changes {
  readonly kind: "changes";
  readonly before: Told;
  readonly now: Told;
}

export type Earlier =
  | { readonly kind: "message"; readonly id: number }
  | { readonly kind: "reply"; readonly to: number | undefined }
  | { readonly kind: "sent"; readonly sent: typeof Sent.Type };

export interface SideThread {
  readonly kind: "side-thread";
  readonly from: Earlier;
}

export interface Ask {
  readonly kind: "ask";
  readonly text: string;
}
