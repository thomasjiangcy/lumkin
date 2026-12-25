import { HardDrive } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import {
  BucketUnusable,
  type FilePlace,
  FileStoreStatus,
} from "@lumkin/api/connections/file-store.ts";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { AskFlag, AskHead, declineAsk, KeyFields, Loading, Unread } from "./ask.ts";
import { words } from "#words.ts";

const Failure = Schema.Literals([...BucketUnusable.fields.why.literals, "failed"]);

const Form = Schema.Struct({
  address: Schema.String,
  name: Schema.String,
  region: Schema.String,
  keyId: Schema.String,
  key: Schema.String,
});

const Field = Schema.Literals(["address", "name", "region", "keyId", "key"]);

const Change = Schema.Literals(["server", "delete-old"]);

export const emptyForm: typeof Form.Type = {
  address: "",
  name: "",
  region: "",
  keyId: "",
  key: "",
};

export const FileStoreAskMessage = UiSchema.TaggedEnum({
  SucceededReadFileStore: { status: FileStoreStatus },
  FailedReadFileStore: {},
  WaitedForMove: {},
  RequestedRead: {},
  RequestedForm: {},
  RequestedBack: {},
  UpdatedField: { field: Field, text: Schema.String },
  RequestedConnect: {},
  RequestedChange: { change: Change },
  SucceededChangeFileStore: { status: FileStoreStatus },
  FailedChangeFileStore: { failure: Failure },
  RequestedDecline: {},
  SucceededDeclineFileStore: {},
  FailedDeclineFileStore: {},
});

export class ReadFileStore extends Command.Service<ReadFileStore>()("thread/ReadFileStore", {
  args: {},
  success: FileStoreAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.fileStore.status().pipe(
          Effect.match({
            onSuccess: (status) => FileStoreAskMessage.SucceededReadFileStore({ status }),
            onFailure: () => FileStoreAskMessage.FailedReadFileStore(),
          }),
        );
    }),
  );
}

export const WaitForMove = Command.make("WaitForMove", {}, () =>
  Effect.as(Effect.sleep(1000), FileStoreAskMessage.WaitedForMove()),
);

export class UseBucket extends Command.Service<UseBucket>()("thread/UseBucket", {
  args: { form: Form },
  success: FileStoreAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ form }) =>
        lumkin.fileStore
          .useBucket({
            payload: {
              address: form.address.trim(),
              name: form.name.trim(),
              region: form.region.trim(),
              keyId: form.keyId.trim(),
              key: Redacted.make(form.key.trim()),
            },
          })
          .pipe(
            Effect.match({
              onSuccess: (status) => FileStoreAskMessage.SucceededChangeFileStore({ status }),
              onFailure: (error) =>
                FileStoreAskMessage.FailedChangeFileStore({
                  failure: error._tag === "BucketUnusable" ? error.why : "failed",
                }),
            }),
          );
    }),
  );
}

export class ChangeFileStore extends Command.Service<ChangeFileStore>()("thread/ChangeFileStore", {
  args: { change: Change },
  success: FileStoreAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { fileStore } = yield* HttpApiClient.make(LumkinApi);

      return ({ change }) =>
        (change === "server" ? fileStore.useServer() : fileStore.deleteOld()).pipe(
          Effect.match({
            onSuccess: (status) => FileStoreAskMessage.SucceededChangeFileStore({ status }),
            onFailure: () => FileStoreAskMessage.FailedChangeFileStore({ failure: "failed" }),
          }),
        );
    }),
  );
}

export class DeclineFileStore extends Command.Service<DeclineFileStore>()(
  "thread/DeclineFileStore",
  { args: { thread: ThreadId, toolCallId: Schema.String }, success: FileStoreAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => FileStoreAskMessage.SucceededDeclineFileStore(),
              onFailure: () => FileStoreAskMessage.FailedDeclineFileStore(),
            }),
          ),
    ),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  address: words.filesCardWrongAddress,
  bucket: words.filesCardNoBucket,
  region: words.filesCardWrongRegion,
  key: words.filesCardKeyRefused,
  other: words.filesCardWrongAnswer,
  failed: words.cardsFailed,
};

const fields: ReadonlyArray<{
  readonly field: typeof Field.Type;
  readonly name: string;
  readonly shown: boolean;
}> = [
  { field: "address", name: words.filesCardAddress, shown: true },
  { field: "name", name: words.filesCardBucket, shown: true },
  { field: "region", name: words.filesCardRegion, shown: true },
  { field: "keyId", name: words.filesCardKeyId, shown: true },
  { field: "key", name: words.filesCardKey, shown: false },
];

const nameOf = (place: typeof FilePlace.Type) =>
  place.kind === "server" ? words.filesCardServer : place.name;

const megabyte = 1_000_000;
const sizeOf = (bytes: number) =>
  bytes >= 1000 * megabyte
    ? `${(bytes / (1000 * megabyte)).toFixed(1)} GB`
    : `${bytes === 0 ? 0 : Math.max(1, Math.round(bytes / megabyte))} MB`;

const underWay = (status: typeof FileStoreStatus.Type | null) =>
  status?._tag === "Moving" || status?._tag === "Deleting";

export const FileStoreAskNoDeps = Html.component({
  name: "FileStoreAsk",
  props: Schema.Struct({ id: Schema.String, thread: ThreadId, toolCallId: Schema.String }),
  model: Schema.Struct({
    status: Schema.NullOr(FileStoreStatus),
    unread: Schema.NullOr(Schema.Literals(["failed", "retrying"])),
    changing: Schema.Boolean,
    form: Form,
    sending: Schema.NullOr(Schema.Literals(["bucket", ...Change.literals])),
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: FileStoreAskMessage,
}).make({
  init: ($) =>
    $.set({
      status: null,
      unread: null,
      changing: false,
      form: emptyForm,
      sending: null,
      declining: false,
      failure: null,
    }).run(ReadFileStore.make({})),
  update: {
    SucceededReadFileStore: ($, { status }) => {
      const next = $.model.sending === null ? $.evolve({ status, unread: null }) : $;

      return underWay($.model.sending === null ? status : $.model.status)
        ? next.run(WaitForMove.make())
        : next;
    },
    FailedReadFileStore: ($) =>
      underWay($.model.status) ? $.run(WaitForMove.make()) : $.evolve({ unread: "failed" }),
    WaitedForMove: ($) => $.run(ReadFileStore.make({})),
    RequestedRead: ($) => $.evolve({ unread: "retrying" }).run(ReadFileStore.make({})),
    RequestedForm: ($) => $.evolve({ changing: true, failure: null }),
    RequestedBack: ($) => $.evolve({ changing: false, failure: null }),
    UpdatedField: ($, { field, text }) =>
      $.evolve({ form: { ...$.model.form, [field]: text }, failure: null }),
    RequestedConnect: ($) => {
      const { form, sending } = $.model;

      return sending !== null
        ? $.model
        : $.evolve({ sending: "bucket", failure: null }).run(UseBucket.make({ form }));
    },
    RequestedChange: ($, { change }) =>
      $.model.sending !== null
        ? $.model
        : $.evolve({ sending: change, failure: null }).run(ChangeFileStore.make({ change })),
    SucceededChangeFileStore: ($, { status }) => {
      const next = $.evolve({ status, sending: null, changing: false, form: emptyForm });

      return underWay(status) && !underWay($.model.status) ? next.run(WaitForMove.make()) : next;
    },
    FailedChangeFileStore: ($, { failure }) => $.evolve({ sending: null, failure }),
    RequestedDecline: ($) => {
      const { thread, toolCallId } = $.props;

      return $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineFileStore.make({ thread, toolCallId }),
          );
    },
    SucceededDeclineFileStore: ($) => $.evolve({ declining: false }),
    FailedDeclineFileStore: ($) => $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { status, unread, changing, form, sending, declining, failure }) => {
    const id = `${h.props.id}-title`;
    const mark = Icon(h, HardDrive);
    const busy = sending !== null || declining;
    const flag = failure === null ? null : failureWords[failure];
    const decline = (label: string) =>
      h.button
        .class("button", "quiet")
        .attr("type", "button")
        .disabled(busy)
        .on("click", FileStoreAskMessage.RequestedDecline())
        .children(declining ? words.buttonsSkipping : label);
    const other = (label: string, message: typeof FileStoreAskMessage.Type) =>
      h.button
        .class("ask-other", "reach")
        .attr("type", "button")
        .disabled(busy)
        .on("click", message)
        .children(label);
    const change = (change: typeof Change.Type) => FileStoreAskMessage.RequestedChange({ change });
    const card = (key: string) =>
      h.div.key(key).class("ask", "paper", "file-store-ask").attrs({ "aria-labelledby": id });

    if (unread !== null) {
      return Unread(h, {
        id,
        mark,
        title: words.cardsFiles,
        retrying: unread === "retrying",
        retry: FileStoreAskMessage.RequestedRead(),
        notNow: decline(words.buttonsNotNow),
      });
    }
    if (status === null) {
      return Loading(h);
    }
    const asksForBucket = changing || (status._tag === "Kept" && status.place.kind === "server");

    if (asksForBucket) {
      const missing = fields.some(({ field }) => field !== "region" && form[field].trim() === "");

      return h.form
        .key("bucket")
        .class("ask", "paper", failure !== null && failure !== "failed" && "rejected")
        .attrs({ "aria-labelledby": id })
        .on("submit", FileStoreAskMessage.RequestedConnect())
        .children(
          AskHead(
            h,
            {
              id,
              mark,
              title: words.filesCardOwnBucket,
              back: changing && FileStoreAskMessage.RequestedBack(),
              disabled: busy,
            },
            h.p.class("ask-facts").children(words.filesCardOwnBucketFacts),
          ),
          KeyFields(h, {
            fields: fields.map(({ field, name, shown }) => ({
              name,
              shown,
              value: form[field],
              update: (text) => FileStoreAskMessage.UpdatedField({ field, text }),
            })),
            disabled: busy,
            flag,
          }),
          h.div.class("ask-actions").children(
            !changing && decline(words.buttonsNotNow),
            h.button
              .class("button", "primary")
              .attr("type", "submit")
              .disabled(busy || missing)
              .children(sending === "bucket" ? words.buttonsChecking : words.buttonsConnect),
          ),
        );
    }

    switch (status._tag) {
      case "Kept":
        return card("kept").children(
          AskHead(
            h,
            { id, mark, title: words.filesCardKeptIn({ place: nameOf(status.place) }) },
            status.place.kind === "bucket" && h.p.class("ask-facts").children(status.place.host),
            AskFlag(h, flag),
          ),
          h.div.class("ask-actions").children(
            other(words.filesCardChange, FileStoreAskMessage.RequestedForm()),
            decline(words.buttonsNotNow),
            h.button
              .class("button", "primary")
              .attr("type", "button")
              .disabled(busy)
              .on("click", change("server"))
              .children(sending === "server" ? words.filesCardMoving : words.filesCardMoveToServer),
          ),
        );
      case "Moving": {
        const { place, old, moved, total, stopped } = status;

        return card("moving").children(
          AskHead(
            h,
            { id, mark, title: words.filesCardMovingTo({ place: nameOf(place) }) },
            h.p.class("ask-facts").children(words.filesCardMovingFacts),
            AskFlag(h, flag),
          ),
          h.div.class("ask-row").children(
            h.span
              .class("plan-status", stopped !== null && "flagged")
              .attr("role", "status")
              .children(
                stopped === "no-room"
                  ? words.filesCardWaitingForRoom
                  : stopped === "unavailable"
                    ? words.filesCardNotAnswering
                    : total === 0
                      ? words.buttonsStarting
                      : words.filesCardMovedSoFar({ moved: sizeOf(moved), total: sizeOf(total) }),
              ),
            h.progress.class("download").attrs({
              max: String(Math.max(1, total)),
              value: String(moved),
              "aria-label": words.filesCardFilesMoved,
            }),
          ),
          (stopped === "unavailable" || old.kind === "server") &&
            h.div.class("ask-actions").children(
              stopped === "unavailable" &&
                other(words.filesCardOtherKey, FileStoreAskMessage.RequestedForm()),
              old.kind === "server" &&
                h.button
                  .class("button", "quiet")
                  .attr("type", "button")
                  .disabled(busy)
                  .on("click", change("server"))
                  .children(
                    sending === "server" ? words.filesCardMovingBack : words.filesCardMoveBack,
                  ),
            ),
        );
      }
      case "Moved": {
        const { place, old, files, size, lost } = status;

        return card("moved").children(
          AskHead(
            h,
            { id, mark, title: words.filesCardDeleteOld({ place: nameOf(old) }) },
            h.p.class("ask-facts").children(
              words.filesCardMoved({
                count: files - lost,
                size: sizeOf(size),
                place: nameOf(place),
              }),
            ),
            lost > 0 && h.p.class("ask-flag").children(words.filesCardLost({ count: lost })),
            AskFlag(h, flag),
          ),
          h.div.class("ask-actions").children(
            decline(words.filesCardKeep),
            h.button
              .class("button", "primary")
              .attr("type", "button")
              .disabled(busy)
              .on("click", change("delete-old"))
              .children(sending === "delete-old" ? words.filesCardDeleting : words.filesCardDelete),
          ),
        );
      }
      case "Deleting":
        return card("deleting").children(
          AskHead(
            h,
            { id, mark, title: words.filesCardDeletingOld({ place: nameOf(status.old) }) },
            h.p.class("ask-facts").children(words.filesCardDeletingFacts),
          ),
        );
    }
  },
});

export const FileStoreAsk = FileStoreAskNoDeps.pipe(
  Component.provide([
    ReadFileStore.layer,
    UseBucket.layer,
    ChangeFileStore.layer,
    DeclineFileStore.layer,
  ]),
);
