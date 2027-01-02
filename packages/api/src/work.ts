import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { Id } from "./ids.ts";
import { SignedIn } from "./login.ts";

export const Look = Schema.Literals(["sketch", "mockup"]);
export const Shows = Schema.Literals(["screen", "example", "evidence", "document"]);
export const OtherLook = Schema.Struct({ name: Schema.String, css: Schema.String });

export const Drawing = Schema.Struct({
  version: Schema.Int,
  look: Look,
  shows: Shows,
  html: Schema.String,
  css: Schema.String,
  changed: Schema.Array(Schema.String),
  looks: Schema.Array(OtherLook),
});

export const Ran = Schema.Struct({
  version: Schema.Int,
  command: Schema.String,
  path: Schema.NullOr(Schema.String),
  output: Schema.NullOr(Schema.String),
});

export const HandOver = Schema.Struct({
  eye: Schema.Array(Schema.String),
  checked: Schema.Array(Schema.String),
  unsure: Schema.Array(Schema.String),
});

export const PullRequest = Schema.Struct({
  version: Schema.Int,
  repository: Schema.String,
  title: Schema.String,
  opened: Schema.NullOr(Schema.Struct({ number: Schema.Int, url: Schema.String })),
  isBehind: Schema.Boolean,
});

export const Front = Schema.Literals(["notes", "drawing", "running"]);

const Named = Schema.Struct({ id: Id, name: Schema.String });
const Said = Schema.Struct({ text: Schema.String, at: Schema.Int });

export const Piece = Schema.Struct({
  id: Id,
  name: Schema.NullOr(Schema.String),
  purpose: Schema.String,
  notes: Schema.Array(Schema.String),
  decided: Schema.Array(Schema.String),
  open: Schema.Array(Schema.Struct({ id: Schema.Int, text: Schema.String })),
  front: Front,
  drawing: Schema.NullOr(Drawing),
  ran: Schema.NullOr(Ran),
  handOver: Schema.NullOr(HandOver),
  pullRequest: Schema.NullOr(PullRequest),
  needs: Schema.NullOr(Schema.Literal("github")),
  started: Schema.NullOr(Named),
  sentTo: Schema.NullOr(Schema.Struct({ id: Id, version: Schema.Int })),
  said: Schema.NullOr(Said),
  reply: Schema.NullOr(Said),
  doing: Schema.NullOr(Schema.Struct({ name: Schema.String, arguments: Schema.Unknown })),
  working: Schema.Boolean,
  failed: Schema.Boolean,
});

export const PieceLine = Schema.Struct({
  id: Id,
  name: Schema.NullOr(Schema.String),
  purpose: Schema.String,
  open: Schema.NullOr(Schema.String),
  front: Front,
  look: Schema.NullOr(Look),
  shows: Schema.NullOr(Shows),
  handedOver: Schema.Boolean,
  pullRequest: Schema.Literals(["none", "opened"]),
  working: Schema.Boolean,
});

export const AllWork = Schema.Struct({
  hasModel: Schema.Boolean,
  github: Schema.NullOr(Schema.Struct({ account: Schema.String })),
  pieces: Schema.Array(PieceLine),
});

export const Moment = Schema.Struct({
  at: Schema.Int,
  who: Schema.Literals(["person", "lumkin"]),
  text: Schema.String,
  version: Schema.NullOr(Schema.Int),
});

export class NotStarted extends Schema.TaggedError<NotStarted>()(
  "NotStarted",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {}

export class NotOpened extends Schema.TaggedError<NotOpened>()(
  "NotOpened",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {}

const words = {
  text: Schema.Trimmed.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
  key: Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(100)),
};

export const Spot = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(100)),
  words: Schema.String.check(Schema.isMaxLength(200)),
});

const piece = { params: { id: Id }, error: HttpApiError.NotFoundNoContent };

export const WorkGroup = HttpApiGroup.make("work")
  .add(HttpApiEndpoint.get("list", "/api/work", { success: AllWork }))
  .add(
    HttpApiEndpoint.post("start", "/api/work", {
      payload: Schema.Struct(words),
      success: Schema.Struct({ id: Id }),
    }),
  )
  .add(HttpApiEndpoint.get("read", "/api/work/:id", { ...piece, success: Piece }))
  .add(
    HttpApiEndpoint.post("say", "/api/work/:id/messages", {
      ...piece,
      payload: Schema.Struct({ ...words, spot: Schema.NullOr(Spot) }),
    }),
  )
  .add(
    HttpApiEndpoint.post("back", "/api/work/:id/back", {
      ...piece,
      payload: Schema.Struct({ version: Schema.Int }),
    }),
  )
  .add(
    HttpApiEndpoint.post("open", "/api/work/:id/open", {
      params: { id: Id },
      success: Schema.Struct({ address: Schema.String }),
      error: [HttpApiError.NotFoundNoContent, NotStarted],
    }),
  )
  .add(
    HttpApiEndpoint.post("openPullRequest", "/api/work/:id/pull-request", {
      params: { id: Id },
      payload: Schema.Struct({ version: Schema.Int }),
      error: [HttpApiError.NotFoundNoContent, NotOpened],
    }),
  )
  .add(HttpApiEndpoint.delete("disconnectGitHub", "/api/work-connections/github"))
  .add(
    HttpApiEndpoint.get("history", "/api/work/:id/history", {
      ...piece,
      success: Schema.Array(Moment),
    }),
  )
  .add(
    HttpApiEndpoint.get("files", "/api/work/:id/files", {
      ...piece,
      success: Schema.Struct({ paths: Schema.Array(Schema.String), more: Schema.Boolean }),
    }),
  )
  .add(
    HttpApiEndpoint.get("file", "/api/work/:id/file", {
      ...piece,
      query: { path: Schema.String },
      success: Schema.Struct({ text: Schema.String }),
    }),
  )
  .middleware(SignedIn);
