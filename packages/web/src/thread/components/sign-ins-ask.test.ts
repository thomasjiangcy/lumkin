import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { DateTime, Effect } from "effect";
import { uuid } from "#workbench/uuid.ts";

import {
  FinishSignIns,
  ReadSignIns,
  RemovePasskey,
  SignInsAskMessage,
  SignInsAskNoDeps,
  SignOutHere,
  SignOutOne,
  SignOutOthers,
} from "./sign-ins-ask.ts";

const card = { thread: uuid(9), toolCallId: "call-sign-ins" };
const day = 86_400_000;
const now = Date.UTC(2026, 11, 23, 7, 30);

const mac = {
  id: uuid(1),
  device: { app: "safari" as const, system: "mac" as const },
  here: true,
  signedInAt: now - 28 * day,
  lastUsedAt: now,
  unconfirmed: false,
};
const phone = {
  id: uuid(2),
  device: { app: "lumkin" as const, system: "iphone" as const },
  here: false,
  signedInAt: now - 28 * day,
  lastUsedAt: now - day,
  unconfirmed: false,
};
const old = {
  id: uuid(3),
  device: { app: "chrome" as const, system: "windows" as const },
  here: false,
  signedInAt: now - 28 * day,
  lastUsedAt: now - 24 * day,
  unconfirmed: false,
};

const macPasskey = {
  id: "passkey-mac",
  device: { app: "safari" as const, system: "mac" as const },
  madeAt: now - 28 * day,
  lastUsedAt: now,
  unconfirmed: false,
};
const phonePasskey = {
  id: "passkey-phone",
  device: { app: "chrome" as const, system: "iphone" as const },
  madeAt: now - 2 * day,
  lastUsedAt: now - day,
  unconfirmed: false,
};

const lastUsed = DateTime.formatUtc(DateTime.makeUnsafe(Date.UTC(2026, 10, 29)), {
  day: "numeric",
  month: "short",
});

const read = SignInsAskMessage.SucceededReadSignIns({
  signIns: [mac, phone, old],
  passkeys: [macPasskey],
  now,
  timeZone: "Asia/Singapore",
});

const button = (name: string) => HtmlLocator.role("button", { name });
const rows = HtmlLocator.role("listitem");
const alert = HtmlLocator.role("alert");
const others = button("Sign out all others");

const opened = HtmlScene.make(SignInsAskNoDeps, {
  id: "ask-call-sign-ins",
  ...card,
  managesPasskeys: true,
});

it.live("lists each place with when it was used, and signs out the one asked for", () =>
  Effect.gen(function* () {
    (yield* opened)
      .resolve(ReadSignIns, read)
      .expect(rows)
      .toHaveCount(4)
      .expect(button("Remove Safari on Mac"))
      .toBeAbsent()
      .expect(Locator.text("You're here now"))
      .toHaveCount(1)
      .expect(Locator.text("Last used yesterday"))
      .toHaveCount(1)
      .expect(Locator.text(`Last used ${lastUsed}`))
      .toHaveCount(1)
      .click(button("Sign out Chrome on Windows"))
      .expectExact(SignOutOne.make({ id: old.id }))
      .expect(button("Sign out Chrome on Windows"))
      .toBeDisabled()
      .resolve(SignOutOne, SignInsAskMessage.SucceededSignOut({ ids: [old.id] }))
      .expect(HtmlLocator.role("status"))
      .toHaveText("Signed out")
      .expect(others)
      .toBeAbsent()
      .click(button("Done"))
      .expectExact(FinishSignIns.make(card))
      .expect(button("Sign out Safari on Mac"))
      .toBeDisabled()
      .resolve(FinishSignIns, SignInsAskMessage.SucceededFinish());
  }),
);

it.live("signs out everywhere else at once, and keeps this place", () =>
  Effect.gen(function* () {
    (yield* opened)
      .resolve(ReadSignIns, read)
      .click(others)
      .expectExact(SignOutOthers.make({ ids: [phone.id, old.id] }))
      .expect(button("Sign out Safari on Mac"))
      .toBeDisabled()
      .resolve(SignOutOthers, SignInsAskMessage.SucceededSignOut({ ids: [phone.id, old.id] }))
      .expect(HtmlLocator.role("status"))
      .toHaveCount(2)
      .click(button("Sign out Safari on Mac"))
      .expectExact(SignOutHere.make({ id: mac.id }))
      .resolve(SignOutHere, SignInsAskMessage.SucceededSignOut({ ids: [mac.id] }));
  }),
);

it.live("says when something didn't go through, and lets it be tried again", () =>
  Effect.gen(function* () {
    (yield* opened)
      .resolve(ReadSignIns, SignInsAskMessage.FailedReadSignIns())
      .expect(alert)
      .toHaveText("Lumkin didn't answer. Check your connection, and try again.")
      .click(button("Try again"))
      .resolve(ReadSignIns, read)
      .expect(alert)
      .toBeAbsent()
      .click(button("Sign out Chrome on Windows"))
      .resolve(SignOutOne, SignInsAskMessage.FailedSignOut({ ids: [old.id] }))
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(button("Sign out Chrome on Windows"))
      .expectExact(SignOutOne.make({ id: old.id }))
      .expect(alert)
      .toBeAbsent()
      .resolve(SignOutOne, SignInsAskMessage.SucceededSignOut({ ids: [old.id] }));
  }),
);

const newPasskey = {
  ...phonePasskey,
  id: "passkey-new",
  device: { app: "firefox" as const, system: "android" as const },
  unconfirmed: true,
};
const twoPasskeys = SignInsAskMessage.SucceededReadSignIns({
  signIns: [mac, phone],
  passkeys: [macPasskey, phonePasskey, newPasskey],
  now,
  timeZone: "Asia/Singapore",
});
const removePhone = button("Remove Chrome on iPhone");
const removing = RemovePasskey.make({
  id: phonePasskey.id,
  confirmWith: [macPasskey.id],
  here: mac.id,
});

it.live("removes a passkey once a different one confirms it", () =>
  Effect.gen(function* () {
    (yield* opened)
      .resolve(ReadSignIns, twoPasskeys)
      .click(removePhone)
      .expectExact(removing)
      .expect(Locator.text("Confirm with a different passkey."))
      .toHaveCount(1)
      .expect(button("Done"))
      .toBeDisabled()
      .resolve(RemovePasskey, SignInsAskMessage.CancelledRemove())
      .expect(alert)
      .toBeAbsent()
      .click(removePhone)
      .resolve(RemovePasskey, SignInsAskMessage.RefusedRemove())
      .expect(alert)
      .toHaveText("Nothing was removed. Confirm with a different passkey.")
      .click(removePhone)
      .expect(alert)
      .toBeAbsent()
      .resolve(
        RemovePasskey,
        SignInsAskMessage.SucceededRemove({ id: phonePasskey.id, signedOut: [phone.id] }),
      )
      .expect(HtmlLocator.role("status"))
      .toHaveCount(2)
      .expect(button("Remove Safari on Mac"))
      .toBeAbsent();
  }),
);

it.live("leaves passkeys to a browser when it's shown inside the app", () =>
  Effect.gen(function* () {
    (yield* HtmlScene.make(SignInsAskNoDeps, {
      id: "ask-call-sign-ins",
      ...card,
      managesPasskeys: false,
    }))
      .resolve(ReadSignIns, twoPasskeys)
      .expect(rows)
      .toHaveCount(2)
      .expect(Locator.text("Passkeys"))
      .toBeAbsent();
  }),
);
