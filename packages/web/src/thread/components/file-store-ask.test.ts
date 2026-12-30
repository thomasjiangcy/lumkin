import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import type { FileStoreStatus } from "@lumkin/api/connections/file-store.ts";
import { uuid } from "#workbench/uuid.ts";
import { DeclineAsk } from "./ask.ts";
import {
  ChangeFileStore,
  FileStoreAskMessage,
  FileStoreAskNoDeps,
  ReadFileStore,
  UseBucket,
  WaitForMove,
} from "./file-store-ask.ts";

type Status = typeof FileStoreStatus.Type;

const server = { kind: "server" } as const;
const bucket = { kind: "bucket", name: "family", host: "s3.example" } as const;
const moving: Extract<Status, { _tag: "Moving" }> = {
  _tag: "Moving",
  place: bucket,
  old: server,
  moved: 0,
  total: 0,
  stopped: null,
};
const props = { id: "ask-call-files", thread: uuid(3), toolCallId: "call-files" };
const button = (name: string) => HtmlLocator.role("button", { name });
const field = (name: string) => HtmlLocator.placeholder(name);
const alert = HtmlLocator.role("alert");
const read = (status: Status, backupsOn = false) =>
  FileStoreAskMessage.SucceededReadFileStore({ status, backupsOn });
const changed = (status: Status) => FileStoreAskMessage.SucceededChangeFileStore({ status });

const opened = (status: Status) =>
  Effect.map(HtmlScene.make(FileStoreAskNoDeps, props), (scene) =>
    scene.resolve(ReadFileStore, read(status)),
  );

it.live("asks for the bucket, shows the move, then asks about the old copies", () =>
  Effect.gen(function* () {
    const scene = yield* opened({ _tag: "Kept", place: server });

    scene
      .type(field("Address"), "https://s3.example")
      .type(field("Bucket"), "family")
      .type(field("Access key ID"), "id")
      .expect(button("Connect"))
      .toBeDisabled()
      .type(field("Secret access key"), "secret")
      .click(button("Connect"))
      .expectExact(
        UseBucket.make({
          form: {
            address: "https://s3.example",
            name: "family",
            region: "",
            keyId: "id",
            key: "secret",
          },
          evenIfBroad: false,
        }),
      )
      .resolve(UseBucket, FileStoreAskMessage.FailedChangeFileStore({ failure: "key" }))
      .expect(alert)
      .toHaveText("The bucket didn't accept that key. It has to be able to read, write and delete.")
      .click(button("Connect"))
      .resolve(UseBucket, changed(moving))
      .expect(Locator.text("Starting…"))
      .toHaveCount(1)
      .resolve(WaitForMove, FileStoreAskMessage.WaitedForMove())
      .resolve(ReadFileStore, read({ ...moving, moved: 1_200_000_000, total: 3_400_000_000 }))
      .expect(Locator.text("1.2 GB of 3.4 GB"))
      .toHaveCount(1)
      .resolve(WaitForMove, FileStoreAskMessage.WaitedForMove())
      .resolve(ReadFileStore, FileStoreAskMessage.FailedReadFileStore())
      .resolve(WaitForMove, FileStoreAskMessage.WaitedForMove())
      .resolve(
        ReadFileStore,
        read({ _tag: "Moved", place: bucket, old: server, files: 3, size: 3_400_000_000, lost: 1 }),
      )
      .expect(
        Locator.text("1 file couldn't be moved: the old copy was already damaged or missing."),
      )
      .toHaveCount(1)
      .click(button("Delete them"))
      .expectExact(ChangeFileStore.make({ change: "delete-old" }))
      .resolve(ChangeFileStore, changed({ _tag: "Deleting", place: bucket, old: server }))
      .resolve(WaitForMove, FileStoreAskMessage.WaitedForMove())
      .resolve(ReadFileStore, read({ _tag: "Kept", place: bucket }))
      .expect(Locator.text("Files are kept in family"))
      .toHaveCount(1);
  }),
);

it.live("keeps checking a stopped move once, and lets the owner move back", () =>
  Effect.gen(function* () {
    const scene = yield* opened({ ...moving, stopped: "unavailable" });

    scene
      .expect(Locator.text("The bucket isn't answering. Trying again…"))
      .toHaveCount(1)
      .keepPending(WaitForMove)
      .click(button("Move them back"))
      .expectHas(ChangeFileStore.make({ change: "server" }))
      .resolve(ChangeFileStore, changed({ ...moving, place: server, old: bucket }))
      .expect(button("Move them back"))
      .toBeAbsent()
      .resolve(WaitForMove, FileStoreAskMessage.WaitedForMove())
      .resolve(ReadFileStore, read({ _tag: "Kept", place: server }))
      .expect(field("Address"))
      .toHaveCount(1);
  }),
);

it.live("keeps the old copies when the owner says so", () =>
  Effect.gen(function* () {
    const scene = yield* opened({
      _tag: "Moved",
      place: bucket,
      old: server,
      files: 3,
      size: 10,
      lost: 0,
    });

    scene
      .click(button("Keep them"))
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-files" }))
      .resolve(DeclineAsk, true);
  }),
);

it.live("says that backups leave out what's kept in their bucket, once backups are on", () =>
  Effect.gen(function* () {
    const without = Locator.text("Backups won't include files you keep here.");
    const status = { _tag: "Kept", place: server } as const;
    const scene = yield* HtmlScene.make(FileStoreAskNoDeps, props);

    scene.resolve(ReadFileStore, read(status, true)).expect(without).toExist();
    (yield* opened(status)).expect(without).toBeAbsent();
  }),
);
