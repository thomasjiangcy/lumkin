import { Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Clock, DateTime, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

import { Linkable } from "@lumkin/api";
import { ConnectPage } from "#pages/connect/connect-page.ts";
import { PageRoute, ThreadPage } from "#pages/thread-page.ts";
import { MarkRead, SendMessage, StopTurn, UploadFile } from "#thread/components/thread-view.ts";
import { OpenThread } from "#pages/open-thread.ts";
import { CreatePasskey, SetupPage } from "#pages/setup/setup-page.ts";
import { SignInPage, UsePasskey } from "#pages/sign-in/sign-in-page.ts";
import { ReadThread } from "#queries/read-thread.ts";

const root = document.getElementById("root");

if (location.pathname !== "/setup" && location.hash !== "") {
  history.replaceState(null, "", location.pathname);
}

const connectionAt = (path: string) => {
  const name = /^\/connect\/([a-z]+)$/.exec(path)?.[1];

  return Schema.is(Linkable)(name) ? name : null;
};

const page = (root: HTMLElement) => {
  if (location.pathname === "/") {
    document.title = "Lumkin";
    const timeZone = DateTime.zoneMakeLocal().id;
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
      Layer.provide(
        BrowserRouter.layer({ routes: PageRoute, scroll: false, announce: false, focus: false }),
      ),
    );
  }

  const connecting = connectionAt(location.pathname);

  if (connecting !== null) {
    document.title = "Connect · Lumkin";

    return BrowserHost.mount(ConnectPage, { name: connecting, origin: location.origin }, root);
  }

  if (location.pathname === "/sign-in") {
    document.title = "Sign in to Lumkin";
    const next = new URLSearchParams(location.search).get("next") ?? "";

    return BrowserHost.mount(SignInPage, {}, root).pipe(
      Layer.provide([
        UsePasskey.layer,
        connectionAt(next) !== null ? OpenThread.layerTo(next) : OpenThread.layer,
      ]),
    );
  }

  const token = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);

  return BrowserHost.mount(SetupPage, { token }, root).pipe(
    Layer.provide([CreatePasskey.layer, OpenThread.layer]),
  );
};

if (root !== null) {
  Layer.launch(page(root).pipe(Layer.provide(FetchHttpClient.layer))).pipe(Effect.runFork);
}
