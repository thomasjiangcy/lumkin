import { Check, Laptop, MonitorSmartphone, Smartphone, Tablet } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Clock as Now, DateTime, Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { type Device, SignIn } from "@lumkin/api/login.ts";
import { Icon } from "#components/icons.ts";
import { dayOf } from "#domain/thread.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { AskFlag, AskHead, Loading, Unread } from "./ask.ts";
import { type Clock, dayLabel } from "./clock.ts";

const Read = Schema.Struct({
  signIns: Schema.Array(SignIn),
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
        Effect.zip(lumkin.signIns.list(), Now.currentTimeMillis).pipe(
          Effect.match({
            onSuccess: ([signIns, now]) =>
              SignInsAskMessage.SucceededReadSignIns({
                signIns,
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

const appNames: Record<(typeof Device.Type)["app"], string> = {
  lumkin: "Lumkin app",
  safari: "Safari",
  chrome: "Chrome",
  edge: "Edge",
  firefox: "Firefox",
  other: "Browser",
};

const systemNames: Record<(typeof Device.Type)["system"], string | null> = {
  mac: "Mac",
  windows: "Windows",
  linux: "Linux",
  chromeos: "ChromeOS",
  iphone: "iPhone",
  ipad: "iPad",
  android: "Android",
  other: null,
};

const nameOf = ({ app, system }: typeof Device.Type) =>
  systemNames[system] === null ? appNames[app] : `${appNames[app]} on ${systemNames[system]}`;

const iconFor = ({ system }: typeof Device.Type) =>
  system === "iphone" || system === "android" ? Smartphone : system === "ipad" ? Tablet : Laptop;

const lastUsed = (time: number, clock: Clock) => {
  const day = dayOf(time, clock.timeZone);
  const days = Math.round((dayOf(clock.now, clock.timeZone) - day) / 86_400_000);

  return days <= 1
    ? `Last used ${dayLabel(day, clock).toLowerCase()}`
    : `Last used ${DateTime.format(
        DateTime.makeZonedUnsafe(time, { timeZone: clock.timeZone }),
        days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" },
      )}`;
};

export const SignInsAskNoDeps = Html.component({
  name: "SignInsAsk",
  props: Schema.Struct({ id: Schema.String, ...card }),
  model: Schema.Struct({
    read: Schema.NullOr(Read),
    reading: Schema.Boolean,
    signingOut: Schema.Array(Schema.String),
    signedOut: Schema.Array(Schema.String),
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
      finishing: false,
      failed: false,
    }).run(ReadSignIns.make()),
  update: {
    SucceededReadSignIns: ($, { signIns, now, timeZone }) =>
      $.evolve({ read: { signIns, now, timeZone }, reading: false, failed: false }),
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
    RequestedFinish: ($) =>
      $.model.finishing
        ? $.model
        : $.evolve({ finishing: true, failed: false }).run(
            FinishSignIns.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededFinish: ($) => $.evolve({ finishing: false }),
    FailedFinish: ($) => $.evolve({ finishing: false, failed: true }),
  },
  view: (h, { read, reading, signingOut, signedOut, finishing, failed }) => {
    const title = `${h.props.id}-title`;
    const head = {
      id: title,
      mark: Icon(h, MonitorSmartphone),
      title: "Where you're signed in",
    };
    const done = h.button
      .class("button", read === null ? "quiet" : "primary")
      .attr("type", "button")
      .disabled(finishing || signingOut.length > 0)
      .on("click", SignInsAskMessage.RequestedFinish())
      .children("Done");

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
    const { signIns, ...clock } = read;
    const others = signIns.filter(({ id, here }) => !here && !signedOut.includes(id));

    return h.div
      .class("ask", "sign-ins-ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        AskHead(
          h,
          head,
          AskFlag(
            h,
            failed ? "That didn't go through. Check your connection, and try again." : null,
          ),
        ),
        h.ul.class("sign-ins").children(
          signIns.map(({ id, device, here, lastUsedAt }) =>
            h.li
              .key(id)
              .class("sign-in", signedOut.includes(id) && "gone")
              .children(
                Icon(h, iconFor(device)),
                h.div
                  .class("plan-text")
                  .children(
                    h.span.class("sign-in-name").children(nameOf(device)),
                    h.span
                      .class("plan-status")
                      .children(here ? "You're here now" : lastUsed(lastUsedAt, clock)),
                  ),
                signedOut.includes(id)
                  ? h.span
                      .class("connected")
                      .attr("role", "status")
                      .children(Icon(h, Check), "Signed out")
                  : h.button
                      .class("button")
                      .attrs({ type: "button", "aria-label": `Sign out ${nameOf(device)}` })
                      .disabled(
                        finishing || signingOut.includes(id) || (here && signingOut.length > 0),
                      )
                      .on("click", SignInsAskMessage.RequestedSignOut({ id }))
                      .children("Sign out"),
              ),
          ),
        ),
        h.div.class("ask-actions").children(
          others.length > 1 &&
            h.button
              .class("button", "quiet")
              .attr("type", "button")
              .disabled(finishing || signingOut.length > 0)
              .on("click", SignInsAskMessage.RequestedSignOutOthers())
              .children("Sign out all others"),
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
    FinishSignIns.layer,
  ]),
);
