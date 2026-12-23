import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import {
  AllowLargeFiles,
  DeclineLargeFiles,
  TelegramLargeFilesAskMessage,
  TelegramLargeFilesAskNoDeps,
} from "./telegram-large-files-ask.ts";

const opened = HtmlScene.make(TelegramLargeFilesAskNoDeps, {
  id: "ask-call-files",
  thread: uuid(3),
  toolCallId: "call-files",
});

const idBox = HtmlLocator.placeholder("App api_id");
const hashBox = HtmlLocator.placeholder("App api_hash");
const connect = HtmlLocator.role("button", { name: "Connect" });
const alert = HtmlLocator.role("alert");
const hash = "6f1c09b2e4a87d3355c0e1f7a9b4d220";
const refused = "Telegram didn't accept that key. Copy both again from my.telegram.org.";

it.live("asks for the key, says when Telegram turns it down, and when it's connected", () =>
  Effect.gen(function* () {
    const scene = yield* opened;
    const allow = AllowLargeFiles.make({ app: { id: 2840917, hash } });

    scene
      .expect(HtmlLocator.role("link", { name: "Open my.telegram.org" }))
      .toHaveAttribute("href", "https://my.telegram.org/apps")
      .type(idBox, "2840917")
      .expect(connect)
      .toBeDisabled()
      .type(hashBox, "not a hash")
      .click(connect)
      .expect(alert)
      .toHaveText(refused)
      .type(hashBox, ` ${hash} `)
      .expect(alert)
      .toBeAbsent()
      .click(connect)
      .expectExact(allow)
      .resolve(
        AllowLargeFiles,
        TelegramLargeFilesAskMessage.FailedAllowLargeFiles({ failure: "key-refused" }),
      )
      .expect(alert)
      .toHaveText(refused)
      .click(connect)
      .expectExact(allow)
      .resolve(AllowLargeFiles, TelegramLargeFilesAskMessage.SucceededAllowLargeFiles())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Connected")
      .expect(hashBox)
      .toHaveValue("");
  }),
);

it.live("goes on without big files when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineLargeFiles.make({ thread: uuid(3), toolCallId: "call-files" }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineLargeFiles, TelegramLargeFilesAskMessage.SucceededDeclineLargeFiles());
  }),
);
