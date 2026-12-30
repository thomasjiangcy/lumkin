import { Archive } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { DateTime, Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { BackupsStatus, type BackupTrouble } from "@lumkin/api/connections/backups.ts";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { AskFlag, AskHead, DeclineAsk, Loading, NotNow, Unread } from "./ask.ts";
import {
  accessFrom,
  BucketFailure,
  BucketField,
  BucketFields,
  bucketFailureWords,
  BucketForm,
  connectWords,
  emptyForm,
  isIncomplete,
} from "./bucket-form.ts";
import { Copied, Copying, CopyLine, CopyText } from "./copying.ts";
import { locale, words } from "#words.ts";

export const BackupsAskMessage = UiSchema.TaggedEnum({
  SucceededReadBackups: { status: BackupsStatus, filesInBucket: Schema.Boolean },
  FailedReadBackups: {},
  WaitedForBackup: {},
  RequestedRead: {},
  RequestedForm: {},
  RequestedBack: {},
  UpdatedField: { field: BucketField, text: Schema.String },
  RequestedConnect: {},
  SucceededConnect: { status: BackupsStatus },
  FailedConnect: { failure: BucketFailure },
  RequestedCode: {},
  SucceededReadCode: { code: Schema.String },
  FailedReadCode: {},
  RequestedCopy: {},
  FinishedCopy: { copied: Copied },
  RequestedCodeSaved: {},
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
});

export class ReadBackups extends Command.Service<ReadBackups>()("thread/ReadBackups", {
  args: {},
  success: BackupsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { backups, fileStore } = yield* HttpApiClient.make(LumkinApi);

      return () =>
        Effect.all([backups.status(), fileStore.status()], { concurrency: 2 }).pipe(
          Effect.match({
            onSuccess: ([status, { place }]) =>
              BackupsAskMessage.SucceededReadBackups({
                status,
                filesInBucket: place.kind === "bucket",
              }),
            onFailure: () => BackupsAskMessage.FailedReadBackups(),
          }),
        );
    }),
  );
}

export const WaitForBackup = Command.make("WaitForBackup", {}, () =>
  Effect.as(Effect.sleep(2000), BackupsAskMessage.WaitedForBackup()),
);

export class ConnectBackups extends Command.Service<ConnectBackups>()("thread/ConnectBackups", {
  args: { form: BucketForm, evenIfBroad: Schema.Boolean },
  success: BackupsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { backups } = yield* HttpApiClient.make(LumkinApi);

      return ({ form, evenIfBroad }) =>
        backups.connect({ payload: accessFrom(form, evenIfBroad) }).pipe(
          Effect.match({
            onSuccess: (status) => BackupsAskMessage.SucceededConnect({ status }),
            onFailure: (error) =>
              BackupsAskMessage.FailedConnect({
                failure: error._tag === "BucketUnusable" ? error.why : "failed",
              }),
          }),
        );
    }),
  );
}

export class ReadCode extends Command.Service<ReadCode>()("thread/ReadCode", {
  args: {},
  success: BackupsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { backups } = yield* HttpApiClient.make(LumkinApi);

      return () =>
        backups.code().pipe(
          Effect.match({
            onSuccess: ({ code }) => BackupsAskMessage.SucceededReadCode({ code }),
            onFailure: () => BackupsAskMessage.FailedReadCode(),
          }),
        );
    }),
  );
}

export class SayCodeSaved extends Command.Service<SayCodeSaved>()("thread/SayCodeSaved", {
  args: { id: Schema.String },
  success: BackupsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { backups } = yield* HttpApiClient.make(LumkinApi);

      return ({ id }) =>
        backups.codeSaved({ payload: { id } }).pipe(
          Effect.match({
            onSuccess: (status) => BackupsAskMessage.SucceededConnect({ status }),
            onFailure: () => BackupsAskMessage.FailedConnect({ failure: "failed" }),
          }),
        );
    }),
  );
}

const failureWords: Readonly<Record<typeof BucketFailure.Type, string>> = {
  ...bucketFailureWords,
  "has-files": words.backupsCardHasFiles,
  "has-backup": words.backupsCardHasBackup,
};

const troubleWords: Readonly<Record<typeof BackupTrouble.Type, string>> = {
  "not-answering": words.backupsNotAnswering,
  "key-refused": words.backupsKeyRefused,
  "bucket-gone": words.backupsBucketGone,
  "no-room": words.backupsNoRoom,
  unreadable: words.backupsUnreadable,
  unfinished: words.backupsUnfinished,
};

const moment = (time: number) =>
  DateTime.formatLocal(DateTime.makeUnsafe(time), {
    locale,
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  });

const fileOf = (code: string) => `data:text/plain;charset=utf-8,${encodeURIComponent(code)}`;

const firstUnderWay = ({ on }: typeof BackupsStatus.Type) => on !== null && on.safeUpTo === null;

export const BackupsAskNoDeps = Html.component({
  name: "BackupsAsk",
  props: Schema.Struct({ id: Schema.String, thread: ThreadId, toolCallId: Schema.String }),
  model: Schema.Struct({
    status: Schema.NullOr(BackupsStatus),
    filesInBucket: Schema.Boolean,
    unread: Schema.NullOr(Schema.Literals(["failed", "retrying"])),
    changing: Schema.Boolean,
    form: BucketForm,
    code: Schema.NullOr(Schema.String),
    copying: Copying,
    sending: Schema.NullOr(Schema.Literals(["bucket", "code", "code-saved"])),
    declining: Schema.Boolean,
    failure: Schema.NullOr(BucketFailure),
  }),
  message: BackupsAskMessage,
}).make({
  init: ($) =>
    $.set({
      status: null,
      filesInBucket: false,
      unread: null,
      changing: false,
      form: emptyForm,
      code: null,
      copying: "ready",
      sending: null,
      declining: false,
      failure: null,
    }).run(ReadBackups.make({})),
  update: {
    SucceededReadBackups: ($, { status, filesInBucket }) => {
      const next = $.evolve({ status, filesInBucket, unread: null });

      return status.codeToSave !== null && $.model.code === null
        ? next.run(ReadCode.make({}))
        : firstUnderWay(status)
          ? next.run(WaitForBackup.make())
          : next;
    },
    FailedReadBackups: ($) =>
      $.model.status === null ? $.evolve({ unread: "failed" }) : $.run(WaitForBackup.make()),
    WaitedForBackup: ($) => $.run(ReadBackups.make({})),
    RequestedRead: ($) =>
      $.evolve({ unread: "retrying" }).run(
        $.model.status === null ? ReadBackups.make({}) : ReadCode.make({}),
      ),
    RequestedForm: ($) => $.evolve({ changing: true, failure: null }),
    RequestedBack: ($) => $.evolve({ changing: false, code: null, failure: null }),
    UpdatedField: ($, { field, text }) =>
      $.evolve({ form: { ...$.model.form, [field]: text }, failure: null }),
    RequestedConnect: ($) => {
      const { form, sending, failure } = $.model;

      return sending !== null
        ? $.model
        : $.evolve({ sending: "bucket", failure: null }).run(
            ConnectBackups.make({ form, evenIfBroad: failure === "broad-key" }),
          );
    },
    SucceededConnect: ($, { status }) => {
      const next = $.evolve({
        status,
        sending: null,
        changing: false,
        form: emptyForm,
        code: null,
        copying: "ready",
      });

      return status.codeToSave !== null
        ? next.run(ReadCode.make({}))
        : firstUnderWay(status)
          ? next.run(WaitForBackup.make())
          : next;
    },
    FailedConnect: ($, { failure }) => $.evolve({ sending: null, failure }),
    RequestedCode: ($) =>
      $.model.sending !== null
        ? $.model
        : $.evolve({ sending: "code", failure: null }).run(ReadCode.make({})),
    SucceededReadCode: ($, { code }) =>
      $.evolve({ code, copying: "ready", unread: null, sending: null, failure: null }),
    FailedReadCode: ($) =>
      $.model.status?.codeToSave
        ? $.evolve({ unread: "failed", sending: null })
        : $.evolve({ sending: null, failure: "failed" }),
    RequestedCopy: ($) =>
      $.model.code === null
        ? $.model
        : $.run(
            CopyText.make({ text: $.model.code }).pipe(
              Command.map((copied) => BackupsAskMessage.FinishedCopy({ copied })),
            ),
          ),
    FinishedCopy: ($, { copied }) => $.evolve({ copying: copied }),
    RequestedCodeSaved: ($) => {
      const { sending, status } = $.model;

      return sending !== null || !status?.codeToSave
        ? $.model
        : $.evolve({ sending: "code-saved", failure: null }).run(
            SayCodeSaved.make({ id: status.codeToSave.id }),
          );
    },
    RequestedDecline: ($) => {
      const { thread, toolCallId } = $.props;

      return $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineAsk.make({ thread, toolCallId }).pipe(
              Command.map((declined) => BackupsAskMessage.FinishedDecline({ declined })),
            ),
          );
    },
    FinishedDecline: ($, { declined }) =>
      declined ? $.evolve({ declining: false }) : $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, model) => {
    const { status, unread, changing, form, code, copying, sending, declining, failure } = model;
    const id = `${h.props.id}-title`;
    const mark = Icon(h, Archive);
    const busy = sending !== null || declining;
    const flag = failure === null ? null : failureWords[failure];
    const notNow = NotNow(h, {
      disabled: busy,
      declining,
      click: BackupsAskMessage.RequestedDecline(),
    });

    if (unread !== null) {
      return Unread(h, {
        id,
        mark,
        title: words.cardsBackups,
        retrying: unread === "retrying",
        retry: BackupsAskMessage.RequestedRead(),
        notNow,
      });
    }
    if (status === null) {
      return Loading(h);
    }
    const { on, codeToSave } = status;
    const withoutFiles =
      model.filesInBucket && h.p.class("ask-facts").children(words.backupsCardWithoutFiles);

    if (changing || (on === null && codeToSave === null)) {
      return h.form
        .key("bucket")
        .class("ask", "paper", failure !== null && failure !== "failed" && "rejected")
        .attrs({ "aria-labelledby": id })
        .on("submit", BackupsAskMessage.RequestedConnect())
        .children(
          AskHead(
            h,
            {
              id,
              mark,
              title: words.backupsCardTitle,
              back: changing && BackupsAskMessage.RequestedBack(),
              disabled: busy,
            },
            h.p.class("ask-facts").children(words.backupsCardFacts),
            withoutFiles,
          ),
          BucketFields(h, {
            form,
            update: (field, text) => BackupsAskMessage.UpdatedField({ field, text }),
            disabled: busy,
            flag,
          }),
          h.div.class("ask-actions").children(
            !changing && notNow,
            h.button
              .class("button", "primary")
              .attr("type", "submit")
              .disabled(busy || isIncomplete(form))
              .children(connectWords(sending === "bucket", failure)),
          ),
        );
    }
    if (code !== null) {
      return h.div
        .key("code")
        .class("ask", "copy-ask", "paper")
        .attrs({ "aria-labelledby": id })
        .children(
          AskHead(
            h,
            {
              id,
              mark,
              title: codeToSave === null ? words.backupsCardCode : words.backupsCardSaveCode,
              back:
                codeToSave === null
                  ? BackupsAskMessage.RequestedBack()
                  : BackupsAskMessage.RequestedForm(),
              disabled: busy,
            },
            copying === "refused"
              ? AskFlag(h, words.cardsCopyRefused)
              : h.p
                  .class("ask-facts")
                  .children(
                    codeToSave?.changed
                      ? words.backupsCardNewCodeFacts
                      : words.backupsCardSaveCodeFacts,
                  ),
            AskFlag(h, flag),
          ),
          CopyLine(
            h,
            {
              key: "recovery-code",
              label: words.backupsCardCopyCode,
              copying,
              copy: BackupsAskMessage.RequestedCopy(),
            },
            code,
          ),
          h.p.class("ask-note").children(words.backupsCardCodeWarning),
          h.div.class("ask-actions").children(
            h.a
              .class("button", "quiet")
              .attrs({ href: fileOf(code), download: `${words.backupsCardFileName}.txt` })
              .children(words.backupsCardSaveAsFile),
            codeToSave !== null &&
              h.button
                .class("button", "primary")
                .attr("type", "button")
                .disabled(busy)
                .on("click", BackupsAskMessage.RequestedCodeSaved())
                .children(
                  sending === "code-saved" ? words.buttonsStarting : words.backupsCardCodeSaved,
                ),
          ),
        );
    }
    if (on === null || codeToSave !== null) {
      return Loading(h);
    }
    const trouble = on.damaged
      ? words.backupsDamaged
      : on.trouble === null
        ? null
        : troubleWords[on.trouble];

    return h.div
      .key("on")
      .class("ask", "backups-ask", "paper")
      .attrs({ "aria-labelledby": id })
      .children(
        AskHead(
          h,
          { id, mark, title: words.backupsCardBackingUpTo({ name: on.name }) },
          !on.damaged &&
            h.p
              .class("ask-facts")
              .children(
                on.safeUpTo === null
                  ? words.backupsCardFirstUnderWay
                  : words.backupsSafeUpTo({ time: moment(on.safeUpTo) }),
              ),
          withoutFiles,
          AskFlag(h, flag ?? trouble),
        ),
        h.div
          .class("ask-actions")
          .children(
            h.button
              .class("ask-other", "reach")
              .attr("type", "button")
              .disabled(busy)
              .on("click", BackupsAskMessage.RequestedForm())
              .children(words.filesCardChange),
            notNow,
            h.button
              .class("button", "primary")
              .attr("type", "button")
              .disabled(busy)
              .on("click", BackupsAskMessage.RequestedCode())
              .children(words.backupsCardShowCode),
          ),
      );
  },
});

export const BackupsAsk = BackupsAskNoDeps.pipe(
  Component.provide([
    ReadBackups.layer,
    ConnectBackups.layer,
    ReadCode.layer,
    SayCodeSaved.layer,
    CopyText.layer,
    DeclineAsk.layer,
  ]),
);
