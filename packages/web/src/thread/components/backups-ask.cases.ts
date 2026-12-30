import { Case } from "@effect/ui/testing";

import { BackupsAskNoDeps } from "./backups-ask.ts";
import { emptyForm } from "./bucket-form.ts";

const props = { id: "ask-call-backups", thread: "main" as const, toolCallId: "call-backups" };
const bucket = { name: "family-backup", host: "4f1c09b2.r2.cloudflarestorage.com" };
const form = {
  address: "https://4f1c09b2.r2.cloudflarestorage.com",
  name: "family-backup",
  region: "",
  keyId: "6f1c09b2e4a87d3355c0",
  key: "example-key-for-the-picture",
};
const code =
  "lumkin-recovery-eyJ2IjoxLCJ1cmwiOiJodHRwczovLzRmMWMwOWIyLnIyLmNsb3VkZmxhcmVzdG9yYWdlLmNvbS9mYW1pbHktYmFja3VwIiwibmFtZSI6ImZhbWlseS1iYWNrdXAiLCJyZWdpb24iOiJhdXRvIiwiZXhhbXBsZSI6InBpY3R1cmUifQ";
const offered = {
  status: { on: null, codeToSave: null },
  filesInBucket: false,
  unread: null,
  changing: false,
  form: emptyForm,
  code: null,
  copying: "ready",
  sending: null,
  declining: false,
  failure: null,
} as const;
const filled = { ...offered, form };
const toSave = {
  ...offered,
  status: {
    on: null,
    codeToSave: { ...bucket, id: "00000000-0000-4000-8000-000000000007", changed: false },
  },
  code,
} as const;
const on = {
  ...bucket,
  safeUpTo: Date.UTC(2026, 11, 30, 14, 35),
  trouble: null,
  damaged: false,
};
const showing = (now: object) => ({
  ...offered,
  status: { on: { ...on, ...now }, codeToSave: null },
});

export const BackupsAskCases = Case.make(BackupsAskNoDeps, {
  "1-offered": { props, model: offered },
  "1-files-in-bucket": { props, model: { ...offered, filesInBucket: true } },
  "1-filled": { props, model: filled },
  "1-checking": { props, model: { ...filled, sending: "bucket" } },
  "1-key-refused": { props, model: { ...filled, failure: "key" } },
  "1-public": { props, model: { ...filled, failure: "public" } },
  "1-broad-key": { props, model: { ...filled, failure: "broad-key" } },
  "1-has-files": { props, model: { ...filled, failure: "has-files" } },
  "2-code": { props, model: toSave },
  "2-code-copied": { props, model: { ...toSave, copying: "copied" } },
  "2-code-cant-copy": { props, model: { ...toSave, copying: "refused" } },
  "2-new-code": {
    props,
    model: {
      ...toSave,
      status: { on, codeToSave: { ...toSave.status.codeToSave, changed: true } },
    },
  },
  "3-first-under-way": { props, model: showing({ safeUpTo: null }) },
  "4-on": { props, model: showing({}) },
  "4-files-in-bucket": { props, model: { ...showing({}), filesInBucket: true } },
  "4-not-answering": { props, model: showing({ trouble: "not-answering" }) },
  "4-damaged": { props, model: showing({ damaged: true }) },
  "4-changing": { props, model: { ...showing({}), changing: true } },
  "4-code-again": { props, model: { ...showing({}), code } },
  "didnt-go-through": { props, model: { ...showing({}), failure: "failed" } },
  "didnt-answer": { props, model: { ...offered, status: null, unread: "failed" } },
});
