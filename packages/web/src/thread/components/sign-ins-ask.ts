import { Check, KeyRound, MonitorSmartphone } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Clock as Now, DateTime, Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Passkey, SignIn } from "@lumkin/api/login.ts";
import { deviceName } from "@lumkin/words/devices.ts";
import { Icon } from "#components/icons.ts";
import { dayOf } from "#domain/thread.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { usePasskeyOf } from "#queries/use-passkey.ts";
import { AskFlag, AskHead, Loading, Unread } from "./ask.ts";
import type { Clock } from "./clock.ts";
import { deviceIcon } from "./devices.ts";
import { locale, words } from "#words.ts";

const Read = Schema.Struct({
  signIns: Schema.Array(SignIn),
  passkeys: Schema.Array(Passkey),
  now: Schema.Int,
  timeZone: Schema.String,
});

export const SignInsAskMessage = UiSchema.TaggedEnum({
  SucceededReadSignIns: Read.fields,
  FailedReadSignIns: {},
  RequestedRead: {},
  RequestedSignOut: { id: Schema.String },
  SucceededSignOut: { ids: Schema.Array(Schema.String) },
  FailedSignOut: { ids: Schema.Array(Schema.String) },
  RequestedSignOutOthers: {},
  RequestedRemove: { id: Schema.String },
  SucceededRemove: { id: Schema.String, signedOut: Schema.Array(Schema.String) },
  CancelledRemove: {},
  RefusedRemove: {},
  FailedRemove: {},
  RequestedFinish: {},
  SucceededFinish: {},
  FailedFinish: {},
});

export class ReadSignIns extends Command.Service<ReadSignIns>()("thread/ReadSignIns", {
  success: SignInsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        Effect.all([lumkin.signIns.list(), lumkin.signIns.passkeys(), Now.currentTimeMillis], {
          concurrency: "unbounded",
        }).pipe(
          Effect.match({
            onSuccess: ([signIns, passkeys, now]) =>
              SignInsAskMessage.SucceededReadSignIns({
                signIns,
                passkeys,
                now,
                timeZone: DateTime.zoneMakeLocal().id,
              }),
            onFailure: () => SignInsAskMessage.FailedReadSignIns(),
          }),
        );
    }),
  );
}

export class SignOutHere extends Command.Service<SignOutHere>()("thread/SignOutHere", {
  args: { id: Schema.String },
  success: SignInsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ id }) =>
        lumkin.signIn.signOut().pipe(
          Effect.tap(() => Effect.sync(() => location.replace("/sign-in"))),
          Effect.match({
            onSuccess: () => SignInsAskMessage.SucceededSignOut({ ids: [id] }),
            onFailure: () => SignInsAskMessage.FailedSignOut({ ids: [id] }),
          }),
        );
    }),
  );
}

export class SignOutOne extends Command.Service<SignOutOne>()("thread/SignOutOne", {
  args: { id: SignIn.fields.id },
  success: SignInsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ id }) =>
        lumkin.signIns.end({ params: { id } }).pipe(
          Effect.catchTag("NotFound", () => Effect.void),
          Effect.match({
            onSuccess: () => SignInsAskMessage.SucceededSignOut({ ids: [id] }),
            onFailure: () => SignInsAskMessage.FailedSignOut({ ids: [id] }),
          }),
        );
    }),
  );
}

export class SignOutOthers extends Command.Service<SignOutOthers>()("thread/SignOutOthers", {
  args: { ids: Schema.Array(Schema.String) },
  success: SignInsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ ids }) =>
        lumkin.signIns.endOthers().pipe(
          Effect.match({
            onSuccess: () => SignInsAskMessage.SucceededSignOut({ ids }),
            onFailure: () => SignInsAskMessage.FailedSignOut({ ids }),
          }),
        );
    }),
  );
}

export class RemovePasskey extends Command.Service<RemovePasskey>()("thread/RemovePasskey", {
  args: {
    id: Schema.String,
    confirmWith: Schema.Array(Schema.String),
    here: Schema.NullOr(Schema.String),
  },
  success: SignInsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const usePasskey = yield* usePasskeyOf;

      return ({ id, confirmWith, here }) =>
        Effect.gen(function* () {
          const response = yield* usePasskey(confirmWith);
          const { signedOut } = yield* lumkin.signIn
            .removePasskey({ payload: { id, response } })
            .pipe(Effect.catchTag("NotFound", () => Effect.succeed({ signedOut: [] })));

          if (signedOut.some((each) => each === here)) {
            yield* Effect.sync(() => location.replace("/sign-in"));
          }
          return SignInsAskMessage.SucceededRemove({ id, signedOut });
        }).pipe(
          Effect.catchTags({
            NoPasskeyUsed: () => Effect.succeed(SignInsAskMessage.CancelledRemove()),
            BadRequest: () => Effect.succeed(SignInsAskMessage.RefusedRemove()),
          }),
          Effect.orElseSucceed(() => SignInsAskMessage.FailedRemove()),
        );
    }),
  );
}

const card = { thread: ThreadId, toolCallId: Schema.String };

export class FinishSignIns extends Command.Service<FinishSignIns>()("thread/FinishSignIns", {
  args: card,
  success: SignInsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, toolCallId }) =>
        lumkin.signIns.finish({ params: { id: thread, toolCallId } }).pipe(
          Effect.catchTag("NotFound", () => Effect.void),
          Effect.match({
            onSuccess: () => SignInsAskMessage.SucceededFinish(),
            onFailure: () => SignInsAskMessage.FailedFinish(),
          }),
        );
    }),
  );
}

const lastUsed = (time: number, clock: Clock) => {
  const day = dayOf(time, clock.timeZone);
  const days = Math.round((dayOf(clock.now, clock.timeZone) - day) / 86_400_000);

  return days <= 0
    ? words.signInsUsedToday
    : days === 1
      ? words.signInsUsedYesterday
      : words.signInsLastUsed({
          day: DateTime.format(
            DateTime.makeZonedUnsafe(time, { timeZone: clock.timeZone }),
            days < 7 ? { locale, weekday: "long" } : { locale, day: "numeric", month: "short" },
          ),
        });
};

const passkeyName = ({ device, madeAt }: typeof Passkey.Type, clock: Clock) =>
  device === null
    ? words.passkeysFrom({
        day: DateTime.format(DateTime.makeZonedUnsafe(madeAt, { timeZone: clock.timeZone }), {
          locale,
          day: "numeric",
          month: "short",
        }),
      })
    : deviceName(words, device);

const confirming = (
  passkeys: ReadonlyArray<typeof Passkey.Type>,
  removed: ReadonlyArray<string>,
  removing: string,
) =>
  passkeys.flatMap(({ id, unconfirmed }) =>
    unconfirmed || id === removing || removed.includes(id) ? [] : [id],
  );

const Gone = <M>(h: Html.H<M>, label: string) =>
  h.span.class("connected").attr("role", "status").children(Icon(h, Check), label);

export const SignInsAskNoDeps = Html.component({
  name: "SignInsAsk",
  props: Schema.Struct({ id: Schema.String, ...card, managesPasskeys: Schema.Boolean }),
  model: Schema.Struct({
    read: Schema.NullOr(Read),
    reading: Schema.Boolean,
    signingOut: Schema.Array(Schema.String),
    signedOut: Schema.Array(Schema.String),
    removing: Schema.NullOr(Schema.String),
    removed: Schema.Array(Schema.String),
    refused: Schema.Boolean,
    finishing: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: SignInsAskMessage,
}).make({
  init: ($) =>
    $.set({
      read: null,
      reading: true,
      signingOut: [],
      signedOut: [],
      removing: null,
      removed: [],
      refused: false,
      finishing: false,
      failed: false,
    }).run(ReadSignIns.make()),
  update: {
    SucceededReadSignIns: ($, { signIns, passkeys, now, timeZone }) =>
      $.evolve({ read: { signIns, passkeys, now, timeZone }, reading: false, failed: false }),
    FailedReadSignIns: ($) => $.evolve({ reading: false, failed: true }),
    RequestedRead: ($) =>
      $.model.reading ? $.model : $.evolve({ reading: true }).run(ReadSignIns.make()),
    RequestedSignOut: ($, { id }) => {
      const signIn = $.model.read?.signIns.find((each) => each.id === id);

      return signIn === undefined || $.model.signingOut.includes(id)
        ? $.model
        : $.evolve({ signingOut: [...$.model.signingOut, id], failed: false }).run(
            signIn.here ? SignOutHere.make({ id }) : SignOutOne.make({ id: signIn.id }),
          );
    },
    SucceededSignOut: ($, { ids }) =>
      $.evolve({
        signingOut: $.model.signingOut.filter((id) => !ids.includes(id)),
        signedOut: [...new Set([...$.model.signedOut, ...ids])],
      }),
    FailedSignOut: ($, { ids }) =>
      $.evolve({
        signingOut: $.model.signingOut.filter((id) => !ids.includes(id)),
        failed: true,
      }),
    RequestedSignOutOthers: ($) => {
      const ids = ($.model.read?.signIns ?? []).flatMap(({ id, here }) =>
        here || $.model.signedOut.includes(id) ? [] : [id],
      );

      return $.model.signingOut.length > 0
        ? $.model
        : $.evolve({ signingOut: ids, failed: false }).run(SignOutOthers.make({ ids }));
    },
    RequestedRemove: ($, { id }) => {
      const { read, removing, removed } = $.model;
      const confirmWith = confirming(read?.passkeys ?? [], removed, id);

      return removing !== null || confirmWith.length === 0
        ? $.model
        : $.evolve({ removing: id, refused: false, failed: false }).run(
            RemovePasskey.make({
              id,
              confirmWith,
              here: read?.signIns.find(({ here }) => here)?.id ?? null,
            }),
          );
    },
    SucceededRemove: ($, { id, signedOut }) =>
      $.evolve({
        removing: null,
        removed: [...$.model.removed, id],
        signedOut: [...new Set([...$.model.signedOut, ...signedOut])],
      }),
    CancelledRemove: ($) => $.evolve({ removing: null }),
    RefusedRemove: ($) => $.evolve({ removing: null, refused: true }),
    FailedRemove: ($) => $.evolve({ removing: null, failed: true }),
    RequestedFinish: ($) =>
      $.model.finishing
        ? $.model
        : $.evolve({ finishing: true, failed: false }).run(
            FinishSignIns.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededFinish: ($) => $.evolve({ finishing: false }),
    FailedFinish: ($) => $.evolve({ finishing: false, failed: true }),
  },
  view: (h, model) => {
    const { read, reading, signingOut, signedOut, removing, removed } = model;
    const { refused, finishing, failed } = model;
    const busy = finishing || removing !== null;
    const title = `${h.props.id}-title`;
    const head = {
      id: title,
      mark: Icon(h, MonitorSmartphone),
      title: words.cardsSignIns,
    };
    const done = h.button
      .class("button", read === null ? "quiet" : "primary")
      .attr("type", "button")
      .disabled(busy || signingOut.length > 0)
      .on("click", SignInsAskMessage.RequestedFinish())
      .children(words.buttonsDone);

    if (read === null) {
      return failed
        ? Unread(h, {
            ...head,
            retrying: reading,
            retry: SignInsAskMessage.RequestedRead(),
            notNow: done,
          })
        : Loading(h);
    }
    const { signIns, passkeys, ...clock } = read;
    const others = signIns.filter(({ id, here }) => !here && !signedOut.includes(id));

    return h.div
      .class("ask", "sign-ins-ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        AskHead(
          h,
          head,
          AskFlag(h, refused ? words.passkeysRefused : failed ? words.cardsFailed : null),
        ),
        h.ul.class("sign-ins").children(
          signIns.map(({ id, device, here, lastUsedAt }) =>
            h.li
              .key(id)
              .class("sign-in", signedOut.includes(id) && "gone")
              .children(
                Icon(h, deviceIcon(device)),
                h.div
                  .class("plan-text")
                  .children(
                    h.span.class("sign-in-name").children(deviceName(words, device)),
                    h.span
                      .class("plan-status")
                      .children(here ? words.signInsHere : lastUsed(lastUsedAt, clock)),
                  ),
                signedOut.includes(id)
                  ? Gone(h, words.signInsSignedOut)
                  : h.button
                      .class("button")
                      .attrs({
                        type: "button",
                        "aria-label": words.signInsSignOutOf({ device: deviceName(words, device) }),
                      })
                      .disabled(busy || signingOut.includes(id) || (here && signingOut.length > 0))
                      .on("click", SignInsAskMessage.RequestedSignOut({ id }))
                      .children(words.buttonsSignOut),
              ),
          ),
        ),
        h.props.managesPasskeys &&
          h.section.attr("aria-labelledby", `${h.props.id}-passkeys`).children(
            h.h3
              .class("passkeys-title")
              .attr("id", `${h.props.id}-passkeys`)
              .children(words.passkeysTitle),
            h.ul.class("sign-ins").children(
              passkeys.map((passkey) => {
                const { id, lastUsedAt } = passkey;
                const name = passkeyName(passkey, clock);
                const status =
                  removing === id
                    ? words.passkeysConfirm
                    : lastUsedAt !== null && lastUsed(lastUsedAt, clock);

                return h.li
                  .key(id)
                  .class("sign-in", removed.includes(id) && "gone")
                  .children(
                    Icon(h, KeyRound),
                    h.div
                      .class("plan-text")
                      .children(
                        h.span.class("sign-in-name").children(name),
                        status !== false && h.span.class("plan-status").children(status),
                      ),
                    removed.includes(id)
                      ? Gone(h, words.buttonsRemoved)
                      : confirming(passkeys, removed, id).length > 0 &&
                          h.button
                            .class("button")
                            .attrs({ type: "button", "aria-label": words.passkeysRemove({ name }) })
                            .disabled(busy || signingOut.length > 0)
                            .on("click", SignInsAskMessage.RequestedRemove({ id }))
                            .children(words.buttonsRemove),
                  );
              }),
            ),
          ),
        h.div.class("ask-actions").children(
          others.length > 1 &&
            h.button
              .class("button", "quiet")
              .attr("type", "button")
              .disabled(busy || signingOut.length > 0)
              .on("click", SignInsAskMessage.RequestedSignOutOthers())
              .children(words.signInsSignOutOthers),
          done,
        ),
      );
  },
});

export const SignInsAsk = SignInsAskNoDeps.pipe(
  Component.provide([
    ReadSignIns.layer,
    SignOutHere.layer,
    SignOutOne.layer,
    SignOutOthers.layer,
    RemovePasskey.layer,
    FinishSignIns.layer,
  ]),
);
