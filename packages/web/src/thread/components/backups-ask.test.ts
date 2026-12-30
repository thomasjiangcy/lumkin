import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import type { BackupsStatus } from "@lumkin/api/connections/backups.ts";
import { uuid } from "#workbench/uuid.ts";
import { DeclineAsk } from "./ask.ts";
import {
  BackupsAskMessage,
  BackupsAskNoDeps,
  ConnectBackups,
  ReadBackups,
  ReadCode,
  SayCodeSaved,
  WaitForBackup,
} from "./backups-ask.ts";
import { CopyText } from "./copying.ts";

type Status = typeof BackupsStatus.Type;

const bucket = { name: "family", host: "s3.example" };
const off: Status = { on: null, codeToSave: null };
const on = (now: Partial<NonNullable<Status["on"]>> = {}): Status => ({
  on: { ...bucket, safeUpTo: null, trouble: null, damaged: false, ...now },
  codeToSave: null,
});
const toSave = (changed: boolean, status = off): Status => ({
  ...status,
  codeToSave: { ...bucket, id: uuid(9), changed },
});
const props = { id: "ask-call-backups", thread: uuid(3), toolCallId: "call-backups" };
const button = (name: string) => HtmlLocator.role("button", { name });
const field = (name: string) => HtmlLocator.placeholder(name);
const alert = HtmlLocator.role("alert");
const read = (status: Status, filesInBucket = false) =>
  BackupsAskMessage.SucceededReadBackups({ status, filesInBucket });
const connected = (status: Status) => BackupsAskMessage.SucceededConnect({ status });
const code = BackupsAskMessage.SucceededReadCode({ code: "lumkin-recovery-abc" });

const opened = (status: Status) =>
  Effect.map(HtmlScene.make(BackupsAskNoDeps, props), (scene) =>
    scene.resolve(ReadBackups, read(status)),
  );

it.live("asks for the bucket, then the code to be saved, then shows the first backup", () =>
  Effect.gen(function* () {
    const scene = yield* opened(off);

    scene
      .type(field("Address"), "https://s3.example")
      .type(field("Bucket"), "family")
      .type(field("Access key ID"), "id")
      .expect(button("Connect"))
      .toBeDisabled()
      .type(field("Secret access key"), "secret")
      .click(button("Connect"))
      .resolve(ConnectBackups, BackupsAskMessage.FailedConnect({ failure: "has-files" }))
      .expect(alert)
      .toHaveText(
        "Your files are already in this bucket. Use another, so losing one can't lose both.",
      )
      .click(button("Connect"))
      .resolve(ConnectBackups, connected(toSave(false)))
      .resolve(ReadCode, code)
      .expect(Locator.text("Save your recovery code"))
      .toHaveCount(1)
      .expect(Locator.text("lumkin-recovery-abc"))
      .toHaveCount(1)
      .expect(button("Not now"))
      .toBeAbsent()
      .click(button("Copy the recovery code"))
      .expectExact(CopyText.make({ text: "lumkin-recovery-abc" }))
      .resolve(CopyText, "copied")
      .click(button("I've saved it"))
      .expectExact(SayCodeSaved.make({ id: uuid(9) }))
      .resolve(SayCodeSaved, connected(on()))
      .expect(Locator.text("The first backup is under way."))
      .toHaveCount(1)
      .resolve(WaitForBackup, BackupsAskMessage.WaitedForBackup())
      .resolve(ReadBackups, BackupsAskMessage.FailedReadBackups())
      .resolve(WaitForBackup, BackupsAskMessage.WaitedForBackup())
      .resolve(ReadBackups, read(on({ safeUpTo: Date.UTC(2026, 11, 30, 14, 35) })))
      .expect(Locator.text("Backing up to family"))
      .toHaveCount(1)
      .expect(Locator.text("The first backup is under way."))
      .toBeAbsent();
  }),
);

it.live("suggests a narrower key, and takes the one it has when asked to", () =>
  Effect.gen(function* () {
    const scene = yield* opened(off);
    const form = {
      address: "https://s3.example",
      name: "family",
      region: "",
      keyId: "id",
      key: "secret",
    };
    const broad = BackupsAskMessage.FailedConnect({ failure: "broad-key" });

    scene
      .type(field("Address"), form.address)
      .type(field("Bucket"), form.name)
      .type(field("Access key ID"), form.keyId)
      .type(field("Secret access key"), form.key)
      .click(button("Connect"))
      .expectExact(ConnectBackups.make({ form, evenIfBroad: false }))
      .resolve(ConnectBackups, broad)
      .expect(alert)
      .toHaveText("This key opens your other buckets too. One for just this bucket is safer.")
      .type(field("Secret access key"), "other")
      .click(button("Connect"))
      .resolve(ConnectBackups, broad)
      .type(field("Secret access key"), form.key)
      .click(button("Connect"))
      .resolve(ConnectBackups, broad)
      .click(button("Use it anyway"))
      .expectExact(ConnectBackups.make({ form, evenIfBroad: true }))
      .resolve(ConnectBackups, BackupsAskMessage.FailedConnect({ failure: "public" }))
      .expect(alert)
      .toHaveText("Anyone can read this bucket. Make it private, then try again.")
      .expect(button("Connect"))
      .toHaveCount(1);
  }),
);

it.live("shows the code again, and asks for a new one to be saved after the key changes", () =>
  Effect.gen(function* () {
    const scene = yield* opened(on({ safeUpTo: 1, trouble: "key-refused" }));

    scene
      .expect(alert)
      .toHaveText("The bucket no longer accepts the key.")
      .click(button("Show the recovery code"))
      .resolve(ReadCode, code)
      .expect(Locator.text("lumkin-recovery-abc"))
      .toHaveCount(1)
      .expect(button("I've saved it"))
      .toBeAbsent()
      .click(button("Back"))
      .click(button("Change the bucket or key"))
      .type(field("Address"), "https://s3.example")
      .type(field("Bucket"), "family")
      .type(field("Access key ID"), "id")
      .type(field("Secret access key"), "newer")
      .click(button("Connect"))
      .resolve(ConnectBackups, connected(toSave(true, on({ safeUpTo: 1 }))))
      .resolve(ReadCode, code)
      .expect(
        Locator.text(
          "Your key changed, so use this one instead of your old code. Keep it in your password manager.",
        ),
      )
      .toHaveCount(1);
  }),
);

it.live("asks for the code again when it can't be read, and can be put off", () =>
  Effect.gen(function* () {
    const scene = yield* opened(toSave(false));

    scene
      .resolve(ReadCode, BackupsAskMessage.FailedReadCode())
      .click(button("Try again"))
      .resolve(ReadCode, code)
      .expect(button("I've saved it"))
      .toHaveCount(1);

    const later = yield* opened(off);

    later
      .click(button("Not now"))
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-backups" }))
      .resolve(DeclineAsk, true);
  }),
);

it.live("says that files in their own bucket aren't part of it, only when there are any", () =>
  Effect.gen(function* () {
    const without = Locator.text("Files in your own bucket aren't included.");
    const scene = yield* HtmlScene.make(BackupsAskNoDeps, props);

    scene.resolve(ReadBackups, read(off, true)).expect(without).toExist();
    (yield* opened(off)).expect(without).toBeAbsent();
  }),
);
