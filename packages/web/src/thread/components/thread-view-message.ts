import { UiSchema } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Ask } from "@lumkin/api";

export const ThreadViewMessage = UiSchema.TaggedEnum({
  ClickedTool: { key: Schema.String },
  UpdatedDraft: { text: Schema.String },
  RemovedFile: { key: Schema.String },
  PickedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  DraggedFilesIn: {},
  DraggedFilesOut: {},
  ShowedPreview: { key: Schema.String, url: Schema.String },
  UploadProgressed: { key: Schema.String, progress: Schema.Finite },
  Uploaded: { key: Schema.String, hash: Schema.String },
  FailedUpload: { key: Schema.String, failure: Schema.String },
  RequestedSend: {},
  SucceededSendMessage: { key: Schema.String, queueId: Schema.Int, time: Schema.Number },
  StartedThread: {
    key: Schema.String,
    queueId: Schema.Int,
    time: Schema.Number,
    id: Schema.Int,
  },
  FailedSendMessage: { key: Schema.String, text: Schema.String },
  ScrolledThread: { atLatest: Schema.Boolean },
  Waited: { key: Schema.String, seconds: Schema.Int },
  ClickedJumpToLatest: {},
  RequestedStop: {},
  FinishedStop: { stopped: Schema.Boolean },
  ConnectedModel: {},
  WaitedToWelcome: {},
  Welcomed: {},
  RequestedReconnect: { connection: Schema.String },
  RequestedTelegramReconnect: { username: Schema.String },
  CancelledTelegramReconnect: {},
  ToggledAsk: { key: Schema.String },
  OpenedDrawer: { ask: Ask },
  ClosedDrawer: {},
  ClickedThread: { id: Schema.Int },
  ClickedReply: { eventId: Schema.Int },
  Looked: { visible: Schema.NullOr(Schema.Boolean) },
  NearedEarlier: {},
});

export type H = Html.H<typeof ThreadViewMessage.Type>;
