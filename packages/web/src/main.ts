import { BrowserHost } from "@effect/ui/html";
import { Clock, DateTime, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import {
  ConversationPage,
  FinishSignIn,
  ReadMain,
  SendMessage,
  StartSignIn,
  StopTurn,
} from "./conversation-page.ts";
import { OpenConversation } from "./open-conversation.ts";
import { CreatePasskey, SetupPage } from "./setup-page.ts";
import { SignInPage, UsePasskey } from "./sign-in-page.ts";

const root = document.getElementById("root");

// The server sends the same file for each page, so the address says which one this is.
const page = (root: HTMLElement) => {
  if (location.pathname === "/") {
    document.title = "Lumkin";
    const timeZone = DateTime.zoneMakeLocal().id;
    // A phone, say, where Enter starts a new line and lists open as sheets.
    const touch = matchMedia("(pointer: coarse)").matches;

    return Clock.currentTimeMillis.pipe(
      Effect.map((now) => BrowserHost.mount(ConversationPage, { now, timeZone, touch }, root)),
      Layer.unwrap,
      Layer.provide([
        ReadMain.layer,
        SendMessage.layer,
        StopTurn.layer,
        StartSignIn.layer,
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
