import { Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Clock, DateTime, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { PageRoute, ThreadPage } from "#pages/thread-page.ts";
import { MarkRead, SendMessage, StopTurn, UploadFile } from "#thread/components/thread-view.ts";
import { OpenThread } from "#pages/open-thread.ts";
import { CreatePasskey, SetupPage } from "#pages/setup/setup-page.ts";
import { SignInPage, UsePasskey } from "#pages/sign-in/sign-in-page.ts";
import { ReadThread } from "#queries/read-thread.ts";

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

    return Effect.all([Clock.currentTimeMillis, Router.currentRoute(PageRoute)]).pipe(
      Effect.map(([now, route]) =>
        BrowserHost.mount(ThreadPage, { route, now, timeZone, enterSends }, root),
      ),
      Layer.unwrap,
      Layer.provide([
        ReadThread.layer,
        SendMessage.layer,
        UploadFile.layer,
        StopTurn.layer,
        MarkRead.layer,
      ]),
      // One page, whose address only says which thread is open: nothing to announce or scroll to.
      Layer.provide(
        BrowserRouter.layer({ routes: PageRoute, scroll: false, announce: false, focus: false }),
      ),
    );
  }

  if (location.pathname === "/sign-in") {
    document.title = "Sign in to Lumkin";

    return BrowserHost.mount(SignInPage, {}, root).pipe(
      Layer.provide([UsePasskey.layer, OpenThread.layer]),
    );
  }

  // The token is after `#`, so it never reached the server. Take it out of the address bar and
  // history.
  const token = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);

  return BrowserHost.mount(SetupPage, { token }, root).pipe(
    Layer.provide([CreatePasskey.layer, OpenThread.layer]),
  );
};

if (root !== null) {
  Layer.launch(page(root).pipe(Layer.provide(FetchHttpClient.layer))).pipe(Effect.runFork);
}
