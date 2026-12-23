import { Case } from "@effect/ui/testing";

import { uuid } from "#workbench/uuid.ts";
import { SignInsAskNoDeps } from "./sign-ins-ask.ts";

const day = 86_400_000;
const now = Date.UTC(2026, 11, 23, 7, 30);
const props = { id: "ask-sign-ins", thread: "main" as const, toolCallId: "call-sign-ins" };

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
  lastUsedAt: now - 3_600_000,
  unconfirmed: false,
};
const iPad = {
  id: uuid(3),
  device: { app: "lumkin" as const, system: "ipad" as const },
  here: false,
  signedInAt: now - 28 * day,
  lastUsedAt: now - 4 * day,
  unconfirmed: false,
};
const old = {
  id: uuid(4),
  device: { app: "chrome" as const, system: "windows" as const },
  here: false,
  signedInAt: now - 28 * day,
  lastUsedAt: now - 24 * day,
  unconfirmed: false,
};
const unknown = {
  id: uuid(5),
  device: { app: "other" as const, system: "other" as const },
  here: false,
  signedInAt: now - 28 * day,
  lastUsedAt: now - day,
  unconfirmed: false,
};

const reading = {
  read: null,
  reading: true,
  signingOut: [],
  signedOut: [],
  finishing: false,
  failed: false,
};
const showing = (
  ...signIns: ReadonlyArray<typeof mac | typeof phone | typeof iPad | typeof old | typeof unknown>
) => ({
  ...reading,
  reading: false,
  read: { signIns, now, timeZone: "Asia/Singapore" },
});
const model = showing(mac, phone, iPad, old);

export const SignInsAskCases = Case.make(SignInsAskNoDeps, {
  several: { props, model },
  "only-here": { props, model: showing(mac) },
  two: { props, model: showing(mac, phone) },
  unknown: { props, model: showing(mac, unknown) },
  "signing-out": { props, model: { ...model, signingOut: [old.id] } },
  "signed-out": { props, model: { ...model, signedOut: [old.id] } },
  finishing: { props, model: { ...model, finishing: true } },
  failed: { props, model: { ...model, failed: true } },
  unread: { props, model: { ...reading, reading: false, failed: true } },
});
