import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { uuid } from "#workbench/uuid.ts";

import { Lapses } from "./ask.ts";
import {
  CopyCommand,
  DeclineMachineAsk,
  GetJoinCode,
  MachineAskMessage,
  MachineAskNoDeps,
} from "./machine-ask.ts";

const card = { thread: uuid(3), toolCallId: "call-machine" };
const props = { id: "ask-call-machine", ...card, origin: "https://lumkin.example.com" };
const first = { code: "K7QF-2MXP-9TRD", expiresAt: 1_800_000_000_000 };
const next = { code: "V3HN-8KWT-Y6BC", expiresAt: 1_800_000_600_000 };
const commandWith = (code: string) => `curl -fsSL https://lumkin.example.com/join | sh -s ${code}`;

const copy = HtmlLocator.role("button", { name: "Copy the command" });
const copied = HtmlLocator.role("button", { name: "Copied" });
const facts = Locator.text("Run this on the computer you want to add.");
const ranOut = Locator.text("The code ran out. Copy the new one.");

const opened = Effect.map(HtmlScene.make(MachineAskNoDeps, props), (scene) =>
  scene.expectExact(GetJoinCode.make(card)),
);

it.live("copies the command, with the card's code in it", () =>
  Effect.gen(function* () {
    (yield* opened)
      .resolve(GetJoinCode, MachineAskMessage.SucceededGetJoinCode(first))
      .expectMount(Lapses({ expiresAt: first.expiresAt }))
      .expect(copy)
      .toHaveText(commandWith(first.code))
      .click(copy)
      .expectExact(CopyCommand.make({ command: commandWith(first.code) }))
      .resolve(CopyCommand, MachineAskMessage.SucceededCopyCommand())
      .expect(copied)
      .toHaveCount(1);
  }),
);

it.live("gets a new code when one runs out, and says so only if the old one was copied", () =>
  Effect.gen(function* () {
    const ready = (yield* opened).resolve(
      GetJoinCode,
      MachineAskMessage.SucceededGetJoinCode(first),
    );

    ready
      .mounted(Lapses)
      .expectExact(GetJoinCode.make(card))
      .resolve(GetJoinCode, MachineAskMessage.SucceededGetJoinCode(next))
      .expectMount(Lapses({ expiresAt: next.expiresAt }))
      .expect(facts)
      .toHaveCount(1)
      .expect(copy)
      .toHaveText(commandWith(next.code))
      .click(copy)
      .resolve(CopyCommand, MachineAskMessage.SucceededCopyCommand())
      .mounted(Lapses)
      .resolve(GetJoinCode, MachineAskMessage.SucceededGetJoinCode(first))
      .expectMount(Lapses({ expiresAt: first.expiresAt }))
      .expect(ranOut)
      .toHaveCount(1)
      .click(copy)
      .resolve(CopyCommand, MachineAskMessage.SucceededCopyCommand())
      .expect(facts)
      .toHaveCount(1);
  }),
);

it.live("offers to try again when it can't get a code, and can be put off", () =>
  Effect.gen(function* () {
    (yield* opened)
      .resolve(GetJoinCode, MachineAskMessage.FailedGetJoinCode())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Lumkin didn't answer. Check your connection, and try again.")
      .click(HtmlLocator.role("button", { name: "Try again" }))
      .expectExact(GetJoinCode.make(card))
      .resolve(GetJoinCode, MachineAskMessage.SucceededGetJoinCode(first))
      .expectMount(Lapses({ expiresAt: first.expiresAt }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineMachineAsk.make(card))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineMachineAsk, MachineAskMessage.SucceededDeclineMachineAsk());
  }),
);
