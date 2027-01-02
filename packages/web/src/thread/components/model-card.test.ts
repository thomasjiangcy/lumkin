import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { uuid } from "#workbench/uuid.ts";

import { DeclineAsk } from "./ask.ts";
import {
  CancelClaudeDownload,
  CardLeaves,
  CheckClaude,
  ConnectKey,
  FinishSignIn,
  ModelCardEvents,
  ModelCardMessage,
  ModelCardNoDeps,
  DownloadClaude,
  StartSignIn,
  UseClaude,
  WaitForClaudeDownload,
} from "./model-card.ts";
import { ClaudeSignIn } from "./claude-plan.ts";

const providers = { start: "providers" as const, welcome: null };
const claude = { start: "claude" as const, welcome: null };
const asked = { ...providers, asking: { thread: uuid(3), toolCallId: "call-model" } };
const notNow = HtmlLocator.role("button", { name: "Not now" });

const pickOpenAi = HtmlLocator.role("button", { name: "OpenAI ChatGPT plan or API key" });
const pickAnthropic = HtmlLocator.role("button", { name: "Anthropic Claude plan or API key" });
const back = HtmlLocator.role("button", { name: "Back" });
const signIn = HtmlLocator.role("button", { name: "Sign in" });
const alert = HtmlLocator.role("alert");
const connected = Locator.text("Connected");
const openSignIn = HtmlLocator.role("link", { name: "Sign in to ChatGPT" });
const pasted = HtmlLocator.role("textbox", { name: "http://127.0.0.1:1455/auth/callback?…" });
const finish = HtmlLocator.role("button", { name: "Finish" });
const link = (n: number) => `https://auth.openai.com/api/accounts/authorize?state=${n}`;
const address = "http://127.0.0.1:1455/auth/callback?code=ac_1&state=1";

it.live("signs in to ChatGPT with the address pasted back, with a new link if it fails", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, providers);

    scene
      .click(pickOpenAi)
      .click(signIn)
      .expectExact(StartSignIn.make())
      .expect(pasted)
      .toBeDisabled()
      .resolve(StartSignIn, ModelCardMessage.GotSignInLink({ url: link(1) }))
      .expect(openSignIn)
      .toHaveAttributes({ href: link(1), target: "_blank" })
      .expect(finish)
      .toBeDisabled()
      .type(pasted, address)
      .click(finish)
      .expectExact(FinishSignIn.make({ address }))
      .expect(HtmlLocator.role("button", { name: "Signing in…" }))
      .toBeDisabled()
      .resolve(FinishSignIn, ModelCardMessage.FailedSignIn())
      .expectExact(StartSignIn.make())
      .expect(alert)
      .toHaveText("That didn't work. Sign in to ChatGPT again, and paste what it ends on.")
      .expect(pasted)
      .toHaveValue("")
      .resolve(StartSignIn, ModelCardMessage.GotSignInLink({ url: link(2) }))
      .expect(openSignIn)
      .toHaveAttributes({ href: link(2) })
      .type(pasted, address)
      .click(finish)
      .expectExact(FinishSignIn.make({ address }))
      .resolve(FinishSignIn, ModelCardMessage.SignedIn())
      .emitted(ModelCardEvents.Connected());
  }),
);

it.live("says in the card when signing in to ChatGPT can't start, and starts it again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, providers);

    scene
      .click(pickOpenAi)
      .click(signIn)
      .expectExact(StartSignIn.make())
      .resolve(StartSignIn, ModelCardMessage.FailedSignInLink())
      .expect(alert)
      .toHaveText("That didn't start signing in. Check your connection, and try again.")
      .click(signIn)
      .expectExact(StartSignIn.make())
      .expect(alert)
      .toBeAbsent()
      .resolve(StartSignIn, ModelCardMessage.GotSignInLink({ url: link(1) }))
      .expect(openSignIn)
      .toHaveCount(1);
  }),
);

it.live("says it's connected once the page welcomes the owner, then leaves", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, providers);

    scene
      .click(pickOpenAi)
      .click(signIn)
      .expectExact(StartSignIn.make())
      .resolve(StartSignIn, ModelCardMessage.GotSignInLink({ url: link(1) }))
      .type(pasted, address)
      .click(finish)
      .expectExact(FinishSignIn.make({ address }))
      .resolve(FinishSignIn, ModelCardMessage.SignedIn())
      .emitted(ModelCardEvents.Connected())
      .props({ ...providers, welcome: "connected" })
      .expect(connected)
      .toHaveText("Connected")
      .expect(finish)
      .toBeAbsent()
      .expectMount(CardLeaves({ going: false }))
      .props({ ...providers, welcome: "fading" })
      .props({ ...providers, welcome: "going" })
      .expectMount(CardLeaves({ going: true }))
      .mounted(CardLeaves)
      .emitted(ModelCardEvents.Left());
  }),
);

const useKey = HtmlLocator.role("button", { name: "Or use an OpenAI API key" });
const keyBox = HtmlLocator.placeholder("Paste your OpenAI API key");
const connect = HtmlLocator.role("button", { name: "Connect" });

it.live("connects an OpenAI API key instead, and can go back to the plan and the providers", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, providers);

    scene
      .click(pickOpenAi)
      .click(back)
      .expect(signIn)
      .toBeAbsent()
      .click(pickOpenAi)
      .click(useKey)
      .expect(signIn)
      .toBeAbsent()
      .click(back)
      .click(useKey)
      .expect(connect)
      .toBeDisabled()
      .type(keyBox, "sk-test")
      .click(connect)
      .expectExact(ConnectKey.make({ provider: "openai", key: "sk-test" }))
      .expect(HtmlLocator.role("button", { name: "Connecting…" }))
      .toBeDisabled()
      .resolve(ConnectKey, ModelCardMessage.FailedKey({ failure: "failed" }))
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .expect(keyBox)
      .toHaveValue("sk-test")
      .click(connect)
      .expectExact(ConnectKey.make({ provider: "openai", key: "sk-test" }))
      .resolve(ConnectKey, ModelCardMessage.ConnectedKey())
      .emitted(ModelCardEvents.Connected())
      .props({ ...providers, welcome: "connected" })
      .expect(connected)
      .toHaveText("Connected")
      .expectMount(CardLeaves({ going: false }));
  }),
);

const anthropicKeyBox = HtmlLocator.placeholder("Paste your Anthropic API key");
const useAnthropicKey = HtmlLocator.role("button", { name: "Or use an Anthropic API key" });
const checking = Locator.text("Checking…");
const tryAgain = HtmlLocator.role("button", { name: "Try again" });
const signedOut = Locator.text("Not signed in");

it.live("checks Claude Code once Anthropic is picked, and says whether it's signed in", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, providers);

    scene
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .expect(checking)
      .toHaveCount(1)
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1)
      .click(back)
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: true, plan: "Claude Max" }))
      .expect(Locator.text("Claude Max"))
      .toHaveCount(1)
      .expect(Locator.text("Signed in"))
      .toHaveCount(1)
      .expect(tryAgain)
      .toBeAbsent();
  }),
);

it.live("starts at Claude's plan when its sign-in has lapsed, checking Claude Code at once", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .expect(checking)
      .toHaveCount(1)
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1)
      .click(back)
      .expect(pickAnthropic)
      .toHaveCount(1);
  }),
);

const claudeSignIn = HtmlLocator.role("button", { name: "Sign in" });
const cancel = HtmlLocator.role("button", { name: "Cancel" });

it.live("opens Claude Code's own sign-in, and checks again once it ends", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1)
      .click(claudeSignIn)
      .expectMount(ClaudeSignIn())
      .expect(Locator.text("Signing in…"))
      .toHaveCount(1)
      .expect(back)
      .toBeAbsent()
      .expect(useAnthropicKey)
      .toBeAbsent()
      .mounted(ClaudeSignIn, 1000)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: true, plan: "Claude Max" }))
      .expect(Locator.text("Signed in"))
      .toHaveCount(1)
      .expect(cancel)
      .toBeAbsent();
  }),
);

it.live("says when Claude Code's sign-in can't open, and opens it again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .click(claudeSignIn)
      .expectMount(ClaudeSignIn())
      .mounted(ClaudeSignIn, 4000)
      .expect(Locator.text("Couldn't open the sign-in"))
      .toHaveCount(1)
      .click(tryAgain)
      .expectMount(ClaudeSignIn())
      .mounted(ClaudeSignIn, 1000)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1);
  }),
);

it.live("cancels Claude Code's sign-in, and checks again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .click(claudeSignIn)
      .expectMount(ClaudeSignIn())
      .click(cancel)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1)
      .expect(claudeSignIn)
      .toHaveCount(1);
  }),
);

const useIt = HtmlLocator.role("button", { name: "Use it" });

it.live("uses the Claude plan once Claude Code is signed in, saying in the card if it fails", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: true, plan: "Claude Max" }))
      .click(useIt)
      .expectExact(UseClaude.make())
      .expect(HtmlLocator.role("button", { name: "Connecting…" }))
      .toBeDisabled()
      .expect(back)
      .toBeDisabled()
      .resolve(UseClaude, ModelCardMessage.FailedUseClaude())
      .expect(alert)
      .toHaveText("That didn't connect. Check your connection, and try again.")
      .click(useIt)
      .expectExact(UseClaude.make())
      .expect(alert)
      .toBeAbsent()
      .resolve(UseClaude, ModelCardMessage.UsedClaude())
      .emitted(ModelCardEvents.Connected())
      .props({ ...claude, welcome: "connected" })
      .expect(connected)
      .toHaveText("Connected")
      .expect(useIt)
      .toBeAbsent()
      .expect(back)
      .toBeAbsent()
      .expectMount(CardLeaves({ going: false }));
  }),
);

it.live("downloads Claude Code only on Continue, showing how far it has come, then checks it", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.FoundNoClaude())
      .expect(Locator.text("Needs a 150 MB download"))
      .toHaveCount(1)
      .click(HtmlLocator.role("button", { name: "Continue" }))
      .expectExact(DownloadClaude.make())
      .resolve(DownloadClaude, ModelCardMessage.DownloadingClaude({ received: 0, total: null }))
      .expect(Locator.text("Downloading…"))
      .toHaveCount(1)
      .expectExact(WaitForClaudeDownload.make())
      .resolve(WaitForClaudeDownload, ModelCardMessage.WaitedForClaudeDownload())
      .expectExact(CheckClaude.make())
      .resolve(
        CheckClaude,
        ModelCardMessage.DownloadingClaude({ received: 58_000_000, total: 141_000_000 }),
      )
      .expect(Locator.text("Downloading · 58 of 141 MB"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("progressbar"))
      .toHaveAttributes({ value: "58000000", max: "141000000" })
      .expectExact(WaitForClaudeDownload.make())
      .resolve(WaitForClaudeDownload, ModelCardMessage.WaitedForClaudeDownload())
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1)
      .expect(HtmlLocator.role("progressbar"))
      .toBeAbsent();
  }),
);

it.live("stops the download on going back, and starts nothing by only looking", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, providers);

    scene
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.FoundNoClaude())
      .click(back)
      .expect(pickAnthropic)
      .toHaveCount(1)
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.FoundNoClaude())
      .click(HtmlLocator.role("button", { name: "Continue" }))
      .expectExact(DownloadClaude.make())
      .resolve(DownloadClaude, ModelCardMessage.DownloadingClaude({ received: 0, total: null }))
      .keepPending(WaitForClaudeDownload)
      .click(back)
      .expectExact(WaitForClaudeDownload.make(), CancelClaudeDownload.make())
      .resolve(CancelClaudeDownload, ModelCardMessage.CancelledClaudeDownload())
      .resolve(WaitForClaudeDownload, ModelCardMessage.WaitedForClaudeDownload())
      .expect(pickAnthropic)
      .toHaveCount(1);
  }),
);

it.live("stops the download on choosing an API key instead", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.DownloadingClaude({ received: 1, total: 2 }))
      .keepPending(WaitForClaudeDownload)
      .click(HtmlLocator.role("button", { name: "Or use an Anthropic API key" }))
      .expectExact(WaitForClaudeDownload.make(), CancelClaudeDownload.make())
      .resolve(CancelClaudeDownload, ModelCardMessage.CancelledClaudeDownload())
      .resolve(WaitForClaudeDownload, ModelCardMessage.WaitedForClaudeDownload());
  }),
);

it.live("says when Claude Code's download failed, and downloads it again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.FailedClaudeDownload())
      .expect(Locator.text("Couldn't download"))
      .toHaveCount(1)
      .expect(Locator.text("Check that your server can reach", { exact: false }))
      .toHaveCount(1)
      .click(tryAgain)
      .expectExact(DownloadClaude.make())
      .expect(Locator.text("Downloading…"))
      .toHaveCount(1)
      .resolve(DownloadClaude, ModelCardMessage.DownloadingClaude({ received: 0, total: null }))
      .expectExact(WaitForClaudeDownload.make())
      .resolve(WaitForClaudeDownload, ModelCardMessage.WaitedForClaudeDownload())
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1);
  }),
);

it.live("offers to check Claude Code again when it can't be asked", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, claude);

    scene
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.FailedCheckClaude())
      .expect(Locator.text("Couldn't check your sign-in"))
      .toHaveCount(1)
      .click(tryAgain)
      .expectExact(CheckClaude.make())
      .expect(checking)
      .toHaveCount(1)
      .expect(tryAgain)
      .toBeAbsent()
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1);
  }),
);

it.live("connects an Anthropic API key, from under the Claude plan", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, providers);

    scene
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ModelCardMessage.CheckedClaude({ signedIn: false, plan: null }))
      .click(useAnthropicKey)
      .type(anthropicKeyBox, "sk-ant-test")
      .click(back)
      .expect(anthropicKeyBox)
      .toBeAbsent()
      .click(useAnthropicKey)
      .expect(anthropicKeyBox)
      .toHaveValue("")
      .type(anthropicKeyBox, "sk-ant-test")
      .click(connect)
      .expectExact(ConnectKey.make({ provider: "anthropic", key: "sk-ant-test" }))
      .expect(back)
      .toBeDisabled()
      .resolve(ConnectKey, ModelCardMessage.ConnectedKey())
      .emitted(ModelCardEvents.Connected())
      .props({ ...providers, welcome: "connected" })
      .expect(connected)
      .toHaveText("Connected")
      .expect(back)
      .toBeAbsent()
      .expectMount(CardLeaves({ going: false }));
  }),
);

it.live("goes on without a model when asked for one and the owner says not now", () =>
  Effect.gen(function* () {
    const unasked = yield* HtmlScene.make(ModelCardNoDeps, providers);

    unasked.expect(notNow).toBeAbsent();

    const scene = yield* HtmlScene.make(ModelCardNoDeps, asked);

    scene
      .click(notNow)
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-model" }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineAsk, false)
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(notNow)
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-model" }))
      .expect(alert)
      .toBeAbsent()
      .resolve(DeclineAsk, true);
  }),
);

it.live("says it's connected when asked for a model, until the thread hears", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, asked);

    scene
      .click(pickOpenAi)
      .click(signIn)
      .expectExact(StartSignIn.make())
      .resolve(StartSignIn, ModelCardMessage.GotSignInLink({ url: link(1) }))
      .type(pasted, address)
      .click(finish)
      .expectExact(FinishSignIn.make({ address }))
      .resolve(FinishSignIn, ModelCardMessage.SignedIn())
      .emitted(ModelCardEvents.Connected())
      .expect(connected)
      .toHaveCount(1);
  }),
);

it.live("asks for a Google key at once, says when Google refuses it, and goes back", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, providers);
    const pick = HtmlLocator.role("button", { name: "Google API key" });
    const key = HtmlLocator.label("Paste your Google API key");

    scene
      .click(pick)
      .expect(HtmlLocator.role("link", { name: "Get a key from Google" }))
      .toHaveAttributes({ href: "https://aistudio.google.com/apikey", target: "_blank" })
      .type(key, "old")
      .click(HtmlLocator.role("button", { name: "Connect" }))
      .expectExact(ConnectKey.make({ provider: "google", key: "old" }))
      .resolve(ConnectKey, ModelCardMessage.FailedKey({ failure: "refused" }))
      .expect(alert)
      .toHaveText("Google didn't accept that key. Copy it again, and paste it here.")
      .click(back)
      .expect(pick)
      .toHaveCount(1)
      .click(pick)
      .expect(key)
      .toHaveValue("")
      .type(key, "new")
      .click(HtmlLocator.role("button", { name: "Connect" }))
      .resolve(ConnectKey, ModelCardMessage.ConnectedKey())
      .emitted(ModelCardEvents.Connected());
  }),
);

it.live("offers only what can generate images when that's what it's for", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelCardNoDeps, { start: "images", welcome: null });

    scene
      .expect(HtmlLocator.role("form", { name: "Choose a provider for image generation" }))
      .toHaveCount(1)
      .expect(HtmlLocator.role("button", { name: "ChatGPT plan or API key" }))
      .toHaveCount(0)
      .click(HtmlLocator.role("button", { name: "OpenAI API key" }))
      .expect(HtmlLocator.label("Paste your OpenAI API key"))
      .toHaveCount(1)
      .click(HtmlLocator.role("button", { name: "Back" }))
      .click(HtmlLocator.role("button", { name: "Google API key" }))
      .expect(HtmlLocator.label("Paste your Google API key"))
      .toHaveCount(1);
  }),
);
