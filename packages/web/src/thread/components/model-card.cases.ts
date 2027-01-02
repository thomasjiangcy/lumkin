import { Case } from "@effect/ui/testing";

import { ModelCardNoDeps } from "./model-card.ts";

type Model = typeof ModelCardNoDeps.model.Type;

const props = { start: "providers" as const, welcome: null };
const welcomed = { start: "providers" as const, welcome: "connected" as const };
const asked = { ...props, asking: { thread: "main" as const, toolCallId: "call-model" } };

const model = (changes: Partial<Model>): Model => ({
  provider: null,
  signingIn: null,
  claude: null,
  keying: null,
  flag: null,
  connected: false,
  declining: false,
  ...changes,
});

const link = "https://auth.openai.com/api/accounts/authorize?client_id=dynamic_agent_client";
const pasted = "http://127.0.0.1:1455/auth/callback?code=ac_5Kx2&state=Zq81";
const keying = (changes: Partial<NonNullable<Model["keying"]>>): Model["keying"] => ({
  key: "",
  connecting: false,
  failure: null,
  ...changes,
});

const signingIn = (changes: Partial<NonNullable<Model["signingIn"]>>): Model["signingIn"] => ({
  url: link,
  answer: "",
  finishing: false,
  failed: false,
  ...changes,
});

const anthropic = (claude: Model["claude"]) => ({
  props,
  model: model({ provider: "anthropic", claude }),
});

export const ModelCardCases = Case.make(ModelCardNoDeps, {
  providers: { props, model: model({}) },
  "in-models": { props: { ...props, inModels: true }, model: model({}) },
  "in-models-images": {
    props: { ...props, start: "images" as const, inModels: true },
    model: model({}),
  },
  asked: { props: asked, model: model({}) },
  "asked-declining": { props: asked, model: model({ declining: true }) },
  openai: { props, model: model({ provider: "openai" }) },
  "anthropic-key": { props, model: model({ provider: "anthropic", keying: keying({}) }) },
  "claude-checking": anthropic({ state: "checking", plan: null }),
  "claude-absent": anthropic({ state: "absent", plan: null }),
  "claude-downloading-starting": anthropic({ state: "downloading", plan: null }),
  "claude-downloading": anthropic({
    state: "downloading",
    plan: null,
    download: { received: 58_000_000, total: 141_000_000 },
  }),
  "claude-download-failed": anthropic({ state: "download-failed", plan: null }),
  "claude-signed-out": anthropic({ state: "signed-out", plan: null }),
  "claude-signed-in": anthropic({ state: "signed-in", plan: "Claude Max" }),
  "claude-use-failed": {
    props,
    model: model({
      provider: "anthropic",
      claude: { state: "signed-in", plan: "Claude Max" },
      flag: "That didn't connect. Check your connection, and try again.",
    }),
  },
  "claude-no-sign-in": anthropic({ state: "no-sign-in", plan: null }),
  "claude-unavailable": anthropic({ state: "unavailable", plan: null }),
  "anthropic-key-typed": {
    props,
    model: model({ provider: "anthropic", keying: keying({ key: "sk-ant-api03-Hd8" }) }),
  },
  "signing-in-link-coming": {
    props,
    model: model({ provider: "openai", signingIn: signingIn({ url: null }) }),
  },
  "signing-in-not-started": {
    props,
    model: model({
      provider: "openai",
      flag: "That didn't start signing in. Check your connection, and try again.",
    }),
  },
  "signing-in": { props, model: model({ provider: "openai", signingIn: signingIn({}) }) },
  "signing-in-pasted": {
    props,
    model: model({ provider: "openai", signingIn: signingIn({ answer: pasted }) }),
  },
  "signing-in-finishing": {
    props,
    model: model({ provider: "openai", signingIn: signingIn({ answer: pasted, finishing: true }) }),
  },
  "signing-in-failed": {
    props,
    model: model({ provider: "openai", signingIn: signingIn({ failed: true }) }),
  },
  keying: { props, model: model({ provider: "openai", keying: keying({}) }) },
  images: { props: { ...asked, start: "images" as const }, model: model({}) },
  "google-key": { props, model: model({ provider: "google", keying: keying({}) }) },
  "google-key-refused": {
    props,
    model: model({ provider: "google", keying: keying({ key: "AIza", failure: "refused" }) }),
  },
  "keying-typed": {
    props,
    model: model({ provider: "openai", keying: keying({ key: "sk-proj-4fJ2" }) }),
  },
  "keying-connecting": {
    props,
    model: model({ provider: "openai", keying: keying({ key: "sk-proj-4fJ2", connecting: true }) }),
  },
  "keying-failed": {
    props,
    model: model({
      provider: "openai",
      keying: keying({ key: "sk-proj-4fJ2", failure: "failed" }),
    }),
  },
  "connected-plan": {
    props: welcomed,
    model: model({
      provider: "openai",
      signingIn: signingIn({ answer: pasted, finishing: true }),
    }),
  },
  "connected-key": {
    props: welcomed,
    model: model({
      provider: "anthropic",
      keying: keying({ key: "sk-ant-api03-Hd8", connecting: true }),
    }),
  },
});
