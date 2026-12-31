import { Locator } from "@effect/ui/testing";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { DeclineAsk } from "./ask.ts";
import { CredentialsAskMessage, CredentialsAskNoDeps, GiveCredentials } from "./credentials-ask.ts";

const calls = { thread: uuid(3), toolCallId: "call-credentials" };
const planner = {
  variable: "PLANNER_TOKEN",
  name: "Planner token",
  addresses: ["planner.example.com"],
  asksFor: "value",
  page: "https://planner.example.com/settings/tokens",
} as const;
const rota = {
  variable: "ROTA_KEY",
  name: "Rota key",
  addresses: ["rota.example.com", "api.rota.example.com"],
  asksFor: "value",
} as const;
const elsewhere = { ...planner, addresses: ["archive.example.com"], asksFor: "addresses" } as const;

const asking = (
  ...credentials: readonly [typeof planner | typeof rota | typeof elsewhere, ...Array<typeof rota>]
) =>
  HtmlScene.make(CredentialsAskNoDeps, {
    id: "ask-call-credentials",
    ...calls,
    title: "Lumkin needs something",
    asked: { message: "To check the rota.", credentials },
  });

const button = (name: string) => HtmlLocator.role("button", { name });
const alert = HtmlLocator.role("alert");
const plannerBox = HtmlLocator.placeholder("Paste your Planner token");
const rotaBox = HtmlLocator.placeholder("Paste your Rota key");

it.live("asks for everything at once, and says where each one goes", () =>
  Effect.gen(function* () {
    const scene = yield* asking(planner, rota);
    const values = { PLANNER_TOKEN: "pl\u0007", ROTA_KEY: "rk" };

    scene
      .expect(Locator.text("Only sent to planner.example.com."))
      .toExist()
      .expect(Locator.text("Only sent to rota.example.com and api.rota.example.com."))
      .toExist()
      .expect(HtmlLocator.role("link", { name: "Get it at planner.example.com" }))
      .toHaveAttribute("href", planner.page)
      .type(plannerBox, values.PLANNER_TOKEN)
      .expect(button("Save"))
      .toBeDisabled()
      .type(rotaBox, values.ROTA_KEY)
      .click(button("Save"))
      .expect(alert)
      .toHaveText(
        "Your Planner token has characters that can't be sent. Copy it again, and paste it here.",
      )
      .type(plannerBox, "pl")
      .expect(alert)
      .toBeAbsent()
      .click(button("Save"))
      .expectExact(GiveCredentials.make({ ...calls, values: { ...values, PLANNER_TOKEN: "pl" } }))
      .expect(plannerBox)
      .toBeDisabled()
      .resolve(GiveCredentials, CredentialsAskMessage.SucceededGiveCredentials())
      .expect(plannerBox)
      .toHaveValue("");
  }),
);

it.live("only asks to allow a new address for one it already has", () =>
  Effect.gen(function* () {
    const scene = yield* asking(elsewhere);

    scene
      .expect(Locator.text("Your Planner token will also be sent to archive.example.com."))
      .toExist()
      .expect(plannerBox)
      .toBeAbsent()
      .click(button("Allow"))
      .expectExact(GiveCredentials.make({ ...calls, values: {} }))
      .resolve(GiveCredentials, CredentialsAskMessage.FailedGiveCredentials())
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(button("Not now"))
      .expectExact(DeclineAsk.make(calls))
      .resolve(DeclineAsk, true)
      .expect(alert)
      .toBeAbsent();
  }),
);
