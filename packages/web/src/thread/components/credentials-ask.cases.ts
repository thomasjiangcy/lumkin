import { Case } from "@effect/ui/testing";

import { CredentialsAskNoDeps } from "./credentials-ask.ts";

const planner = {
  variable: "PLANNER_TOKEN",
  name: "Planner token",
  addresses: ["planner.example.com"],
  asksFor: "value",
  help: "In Planner, open Settings, then API tokens.",
  page: "https://planner.example.com/settings/tokens",
} as const;
const rota = {
  variable: "ROTA_KEY",
  name: "Rota key",
  addresses: ["rota.example.com", "api.rota.example.com"],
  asksFor: "value",
} as const;
const elsewhere = {
  variable: "PLANNER_TOKEN",
  name: "Planner token",
  addresses: ["archive.example.com"],
  asksFor: "addresses",
} as const;

const message = "To check Planner against your rota every Monday.";
const at = { id: "ask-call-credentials", thread: "main", toolCallId: "call-credentials" } as const;
const one = {
  ...at,
  title: "Lumkin needs your Planner token",
  asked: { message, credentials: [planner] },
} as const;
const two = {
  ...at,
  title: "Lumkin needs 2 things from you",
  asked: { message, credentials: [planner, rota] },
} as const;
const address = {
  ...at,
  title: "Send your Planner token to a new address?",
  asked: { message: "To include last year's deadlines.", credentials: [elsewhere] },
} as const;

const fresh = { values: {}, giving: false, declining: false, failure: null };
const typed = { ...fresh, values: { PLANNER_TOKEN: "pl_8f2c", ROTA_KEY: "rk_1a9d" } };

export const CredentialsAskCases = Case.make(CredentialsAskNoDeps, {
  one: { props: one, model: fresh },
  two: { props: two, model: fresh },
  typed: { props: two, model: typed },
  saving: { props: two, model: { ...typed, giving: true } },
  refused: {
    props: one,
    model: { ...typed, values: { PLANNER_TOKEN: "pl\u0007" }, failure: "refused" },
  },
  failed: { props: two, model: { ...typed, failure: "failed" } },
  "for-a-group": {
    props: { ...one, asked: { ...one.asked, group: { id: "family", name: "Family" } } },
    model: fresh,
  },
  "new-address": { props: address, model: fresh },
  "new-address-failed": { props: address, model: { ...fresh, failure: "failed" } },
  "both-kinds": {
    props: { ...two, asked: { message, credentials: [elsewhere, rota] } },
    model: fresh,
  },
  "not-now": { props: one, model: { ...fresh, declining: true } },
});
