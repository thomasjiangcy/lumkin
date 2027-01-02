import { Case } from "@effect/ui/testing";

import type { ListedModel } from "@lumkin/api";
import { ModelsAskNoDeps } from "./models-ask.ts";

const props = { id: "ask-call-models", thread: "main" as const, toolCallId: "call-models" };

const listed = (
  name: string,
  label: string,
  usualEffort: (typeof ListedModel.Type)["usualEffort"] = null,
) => ({ name, label, usualEffort, efforts: null });

const sonnet = {
  ...listed("claude-sonnet-5-6", "Claude Sonnet 5.6", "medium"),
  efforts: ["low", "medium", "high", "xhigh", "max"] as const,
};
const opus = listed("claude-opus-5-6", "Claude Opus 5.6");
const sol = listed("gpt-6.2-sol", "GPT-6.2 Sol", "low");
const claude = [
  sonnet,
  opus,
  listed("claude-fable-5-2", "Claude Fable 5.2"),
  listed("claude-haiku-5-5", "Claude Haiku 5.5"),
  listed("claude-opus-5", "Claude Opus 5"),
];
const gpt = [
  sol,
  listed("gpt-6.3-astra", "GPT-6.3 Astra"),
  listed("gpt-6-luna", "GPT-6 Luna", "low"),
];
const main = { provider: "claude_plan" as const, model: sonnet, effort: null };

const first = {
  main,
  draft: main,
  images: null,
  imagesDraft: null,
  reading: false,
  unread: false,
  available: [
    { provider: "claude_plan" as const, models: claude, images: [] },
    { provider: "chatgpt_plan" as const, models: gpt, images: [] },
  ],
  view: "models" as const,
  find: "",
  all: [],
  saving: false,
  saved: false,
  declining: false,
  flag: null,
};
const banana = listed("gemini-nano-banana-3", "Nano Banana 3");
const google = {
  ...first,
  images: { provider: "google_api" as const, model: banana },
  imagesDraft: { provider: "google_api" as const, model: banana },
  available: [
    ...first.available,
    {
      provider: "google_api" as const,
      models: [listed("gemini-helium", "Gemini Helium", "high")],
      images: [banana, listed("gemini-3-pro-image", "Gemini 3 Pro Image")],
    },
  ],
};
const moved = {
  ...first,
  draft: { provider: "chatgpt_plan" as const, model: sol, effort: "high" as const },
};
const many = {
  ...first,
  view: "main" as const,
  available: [
    { provider: "claude_plan" as const, models: claude, images: [] },
    {
      provider: "openai_api" as const,
      models: [...gpt, ...Array.from({ length: 9 }, (_, n) => listed(`gpt-5.${n}`, `GPT-5.${n}`))],
      images: [],
    },
  ],
};

export const ModelsAskCases = Case.make(ModelsAskNoDeps, {
  models: { props, model: first },
  moved: { props, model: moved },
  saving: { props, model: { ...moved, saving: true } },
  saved: { props, model: { ...moved, saved: true } },
  refused: {
    props,
    model: { ...moved, flag: "GPT-6.2 Sol didn't answer, so nothing has changed." },
  },
  images: { props, model: google },
  image: { props, model: { ...google, view: "image" } },
  main: { props, model: { ...first, view: "main" } },
  many: { props, model: many },
  found: { props, model: { ...many, find: "luna" } },
  "not-found": { props, model: { ...many, find: "kimi" } },
  "not-listed": {
    props,
    model: {
      ...first,
      view: "main",
      available: [
        { provider: "claude_plan", models: null, images: [] },
        { provider: "chatgpt_plan", models: gpt, images: [] },
      ],
    },
  },
  listing: { props, model: { ...first, view: "main", available: null } },
  effort: { props, model: { ...first, view: "effort" } },
  "effort-unknown": {
    props,
    model: { ...first, view: "effort", draft: { ...main, model: opus } },
  },
  unread: { props, model: { ...first, main: null, draft: null, unread: true } },
});
