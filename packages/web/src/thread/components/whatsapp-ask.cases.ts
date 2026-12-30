import { Case } from "@effect/ui/testing";
import { Layer, Stream } from "effect";

import { LinkWhatsApp } from "./link-whatsapp.ts";
import { WhatsAppAskNoDeps } from "./whatsapp-ask.ts";

const props = {
  id: "ask-call-whatsapp",
  thread: "main" as const,
  toolCallId: "call-whatsapp",
  reconnecting: false,
};
const risk = {
  step: "risk" as const,
  replacing: null,
  attempt: 0,
  qr: null,
  link: null,
  opened: false,
  expired: false,
  declining: false,
  failure: null,
};
const linking = { ...risk, step: "linking" as const, attempt: 1 };
const pairing = {
  ...risk,
  step: "pairing" as const,
  link: {
    url: "https://wa.me/15550000001?text=Lumkin%20Zx8mQ2",
    expiresAt: 4102444800000,
  },
};
const qr = `https://wa.me/settings/linked_devices#${"2@Zx8mQ2vXf9kLm3pR7sT1uW5yZ0bC4dE6gJ8".repeat(5)}`;

const layer = Layer.succeed(LinkWhatsApp, { steps: Stream.never });

export const WhatsAppAskCases = Case.make(WhatsAppAskNoDeps, {
  unread: { props, model: { ...risk, step: "unread" } },
  risk: { props, model: risk },
  replace: { props, model: { ...risk, replacing: "+15550000001" } },
  reconnect: { props: { ...props, reconnecting: true }, model: risk },
  declining: { props, model: { ...risk, declining: true } },
  starting: { props, model: linking, layer },
  scan: { props, model: { ...linking, qr }, layer },
  "code-expired": { props, model: { ...linking, failure: "expired" } },
  "needs-passkey": { props, model: { ...linking, failure: "needs-passkey" } },
  unavailable: { props, model: { ...linking, failure: "unavailable" } },
  pair: { props, model: pairing },
  "pair-opened": { props, model: { ...pairing, opened: true } },
  "pair-expired": { props, model: { ...pairing, expired: true } },
  "pair-failed": { props, model: { ...pairing, link: null, failure: "failed" } },
  done: { props, model: { ...risk, step: "done" } },
});
