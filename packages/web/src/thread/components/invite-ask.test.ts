import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { Lapses } from "./ask.ts";
import {
  CancelInvite,
  CopyLink,
  GetInviteLink,
  InviteAskMessage,
  InviteAskNoDeps,
} from "./invite-ask.ts";

const card = { thread: uuid(3), toolCallId: "call-invite" };
const props = { id: "ask-call-invite", ...card, name: "Ana" };
const link = { url: "https://lumkin.example.com/invite#first", expiresAt: 1_800_000_000_000 };
const next = { url: "https://lumkin.example.com/invite#next", expiresAt: 1_800_600_000_000 };

const copy = HtmlLocator.role("button", { name: "Copy the link" });

const opened = Effect.map(HtmlScene.make(InviteAskNoDeps, props), (scene) =>
  scene.expectExact(GetInviteLink.make(card)),
);

it.live("copies the link, and gets another when it runs out", () =>
  Effect.gen(function* () {
    (yield* opened)
      .resolve(GetInviteLink, InviteAskMessage.SucceededGetInviteLink(link))
      .expectMount(Lapses({ expiresAt: link.expiresAt }))
      .expect(copy)
      .toHaveText(link.url)
      .click(copy)
      .expectExact(CopyLink.make({ url: link.url }))
      .resolve(CopyLink, InviteAskMessage.SucceededCopyLink())
      .expect(HtmlLocator.role("button", { name: "Copied" }))
      .toHaveCount(1)
      .mounted(Lapses)
      .expectExact(GetInviteLink.make(card))
      .resolve(GetInviteLink, InviteAskMessage.SucceededGetInviteLink(next))
      .expectMount(Lapses({ expiresAt: next.expiresAt }))
      .expect(copy)
      .toHaveText(next.url);
  }),
);

it.live("offers to try again when it can't get a link, and can be cancelled", () =>
  Effect.gen(function* () {
    (yield* opened)
      .resolve(GetInviteLink, InviteAskMessage.FailedGetInviteLink())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Lumkin didn't answer. Check your connection, and try again.")
      .click(HtmlLocator.role("button", { name: "Try again" }))
      .expectExact(GetInviteLink.make(card))
      .resolve(GetInviteLink, InviteAskMessage.SucceededGetInviteLink(link))
      .expectMount(Lapses({ expiresAt: link.expiresAt }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .click(HtmlLocator.role("button", { name: "Cancel invite" }))
      .expectExact(CancelInvite.make(card))
      .expect(HtmlLocator.role("button", { name: "Cancelling…" }))
      .toBeDisabled()
      .resolve(CancelInvite, InviteAskMessage.SucceededCancelInvite());
  }),
);
