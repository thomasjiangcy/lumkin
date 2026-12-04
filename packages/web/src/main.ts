import { BrowserHost } from "@effect/ui/html";
import { Clock, DateTime, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import {
  ConversationPage,
  CheckClaude,
  ConnectKey,
  ConnectSearch,
  DeclineAsks,
  FinishSignIn,
  RetryClaudeDownload,
  SendMessage,
  UploadFile,
  StartSignIn,
  StopTurn,
  UseClaude,
} from "#pages/conversation-page.ts";
import { OpenConversation } from "#pages/open-conversation.ts";
import { CreatePasskey, SetupPage } from "#pages/setup/setup-page.ts";
import { SignInPage, UsePasskey } from "#pages/sign-in/sign-in-page.ts";
import { ReadMain } from "#queries/read-main.ts";

const root = document.getElementById("root");

// Only a setup link carries anything after #. Sent on from it, say once there's an owner, a browser
// keeps it, so it's taken out of the address.
if (location.pathname !== "/setup" && location.hash !== "") {
  history.replaceState(null, "", location.pathname);
}

// The server sends the same file for each page, so the address says which one this is.
const page = (root: HTMLElement) => {
  if (location.pathname === "/") {
    document.title = "Lumkin";
    const timeZone = DateTime.zoneMakeLocal().id;
    // A phone's keyboard has no other key for a new line.
    const enterSends = !matchMedia("(pointer: coarse)").matches;

    return Clock.currentTimeMillis.pipe(
      Effect.map((now) => BrowserHost.mount(ConversationPage, { now, timeZone, enterSends }, root)),
      Layer.unwrap,
      Layer.provide([
        ReadMain.layer,
        RetryClaudeDownload.layer,
        SendMessage.layer,
        UploadFile.layer,
        StopTurn.layer,
        UseClaude.layer,
        StartSignIn.layer,
        CheckClaude.layer,
        ConnectKey.layer,
        ConnectSearch.layer,
        DeclineAsks.layer,
        FinishSignIn.layer,
      ]),
    );
  }

  if (location.pathname === "/sign-in") {
    document.title = "Sign in to Lumkin";

    return BrowserHost.mount(SignInPage, {}, root).pipe(
      Layer.provide([UsePasskey.layer, OpenConversation.layer]),
    );
  }

  // The token is after `#`, so it never reached the server. Take it out of the address bar and
  // history.
  const token = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);

  return BrowserHost.mount(SetupPage, { token }, root).pipe(
    Layer.provide([CreatePasskey.layer, OpenConversation.layer]),
  );
};

if (root !== null) {
  Layer.launch(page(root).pipe(Layer.provide(FetchHttpClient.layer))).pipe(Effect.runFork);
}
