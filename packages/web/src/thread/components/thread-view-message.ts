import { UiSchema } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Ask } from "@lumkin/api";
import { Dimensions, StoredFile } from "@lumkin/api/content.ts";
import { Id } from "@lumkin/api/ids.ts";
import { ReconnectingChannel } from "./disconnected.ts";

export const ThreadViewMessage = UiSchema.TaggedEnum({
  ClickedTool: { key: Schema.String },
  UpdatedDraft: { text: Schema.String },
  RemovedFile: { key: Schema.String },
  PickedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  DraggedFilesIn: {},
  DraggedFilesOut: {},
  ShowedPreview: { key: Schema.String, url: Schema.String },
  UploadProgressed: { key: Schema.String, progress: Schema.Finite },
  Uploaded: {
    key: Schema.String,
    hash: Schema.String,
    dimensions: Schema.optionalKey(Dimensions),
  },
  FailedUpload: { key: Schema.String, failure: Schema.String },
  RequestedSend: {},
  SucceededSendMessage: { key: Schema.String, queueId: Id, time: Schema.Number },
  StartedThread: {
    key: Schema.String,
    queueId: Id,
    time: Schema.Number,
    id: Id,
  },
  ClickedEdit: {
    key: Schema.String,
    text: Schema.String,
    files: Schema.Array(StoredFile),
  },
  FailedSendMessage: { key: Schema.String, text: Schema.String, idempotencyKey: Schema.String },
  ScrolledThread: { atLatest: Schema.Boolean },
  Waited: { key: Schema.String, seconds: Schema.Int },
  ClickedJumpToLatest: {},
  RequestedStop: {},
  FinishedStop: { stopped: Schema.Boolean },
  ConnectedModel: {},
  WaitedToWelcome: {},
  Welcomed: {},
  RequestedReconnect: { connection: Schema.String },
  RequestedChannelReconnect: ReconnectingChannel.fields,
  CancelledChannelReconnect: {},
  ToggledAsk: { key: Schema.String },
  OpenedDrawer: { ask: Ask },
  ClosedDrawer: { atOnce: Schema.Boolean },
  ClickedThread: { id: Id },
  ClickedReply: { eventId: Id },
  Looked: { visible: Schema.NullOr(Schema.Boolean) },
  NearedEarlier: {},
});

export type H = Html.H<typeof ThreadViewMessage.Type>;
