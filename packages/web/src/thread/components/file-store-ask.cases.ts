import { Case } from "@effect/ui/testing";

import { emptyForm } from "./bucket-form.ts";
import { FileStoreAskNoDeps } from "./file-store-ask.ts";

const props = { id: "ask-call-files", thread: "main" as const, toolCallId: "call-files" };
const server = { kind: "server" } as const;
const bucket = {
  kind: "bucket",
  name: "family-files",
  host: "4f1c09b2.r2.cloudflarestorage.com",
} as const;
const form = {
  address: "https://4f1c09b2.r2.cloudflarestorage.com",
  name: "family-files",
  region: "",
  keyId: "6f1c09b2e4a87d3355c0",
  key: "example-key-for-the-picture",
};
const offered = {
  status: { _tag: "Kept", place: server },
  backupsOn: false,
  unread: null,
  changing: false,
  form: emptyForm,
  sending: null,
  declining: false,
  failure: null,
} as const;
const filled = { ...offered, form };
const kept = { ...offered, status: { _tag: "Kept", place: bucket } } as const;
const going = {
  _tag: "Moving",
  place: bucket,
  old: server,
  moved: 1_240_000_000,
  total: 3_410_000_000,
  stopped: null,
} as const;
const done = {
  _tag: "Moved",
  place: bucket,
  old: server,
  files: 214,
  size: 3_410_000_000,
  lost: 0,
} as const;

export const FileStoreAskCases = Case.make(FileStoreAskNoDeps, {
  "1-offered": { props, model: offered },
  "1-backups-on": { props, model: { ...offered, backupsOn: true } },
  "1-filled": { props, model: filled },
  "1-checking": { props, model: { ...filled, sending: "bucket" } },
  "1-key-refused": { props, model: { ...filled, failure: "key" } },
  "1-public": { props, model: { ...filled, failure: "public" } },
  "1-broad-key": { props, model: { ...filled, failure: "broad-key" } },
  "2-moving": { props, model: { ...offered, status: going } },
  "2-starting": { props, model: { ...offered, status: { ...going, moved: 0, total: 0 } } },
  "2-bucket-silent": {
    props,
    model: { ...offered, status: { ...going, stopped: "unavailable" } },
  },
  "2-moving-back": {
    props,
    model: {
      ...offered,
      status: { ...going, place: server, old: bucket, stopped: "no-room" },
    },
  },
  "3-moved": { props, model: { ...offered, status: done } },
  "3-moved-some-lost": { props, model: { ...offered, status: { ...done, lost: 2 } } },
  "4-deleting": {
    props,
    model: { ...offered, status: { _tag: "Deleting", place: bucket, old: server } },
  },
  "5-kept-in-bucket": { props, model: kept },
  "5-changing": { props, model: { ...kept, changing: true } },
  "didnt-go-through": { props, model: { ...kept, failure: "failed" } },
  "didnt-answer": { props, model: { ...offered, status: null, unread: "failed" } },
});
