import { Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Clock, DateTime, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

import { askAt, canReturnTo, liveAt, nookAt } from "#pages/addresses.ts";
import { AddDevice, AddDevicePage } from "#pages/add-device/add-device-page.ts";
import { AskPage } from "#pages/asks/ask-page.ts";
import { BuildPage, BuildRoute, DisconnectGitHub, StartPiece } from "#pages/build/build-page.ts";
import { GoBackTo } from "#pages/build/inside.ts";
import { OpenPullRequest, OpenSite, SayTo, StopWork } from "#pages/build/piece-view.ts";
import { LivePage } from "#pages/live/live-page.ts";
import { NookPage } from "#pages/nook/nook-page.ts";
import { OpenOutsidePage } from "#pages/nook/open-outside-page.ts";
import { fillTelegram, isInTelegram, startedAt, startVisit } from "#pages/nook/telegram.ts";
import { NooksPage } from "#pages/nooks/nooks-page.ts";
import { Info, InfoPage, infoTitle } from "#pages/info/info-page.ts";
import { Follow, MacPage } from "#pages/mac/mac-page.ts";
import { PageRoute, ThreadPage } from "#pages/thread-page.ts";
import {
  MarkRead,
  LetGo,
  SendMessage,
  StopTurn,
  UploadFile,
} from "#thread/components/thread-view.ts";
import { ReadAgain } from "#thread/components/tool-output.ts";
import { OpenThread } from "#pages/open-thread.ts";
import { ApproveApp, ConnectAppPage, ReturnToApp } from "#pages/connect-app/connect-app-page.ts";
import { CreatePasskey, SetupPage } from "#pages/setup/setup-page.ts";
import { Reconnectable, ReconnectPage } from "#pages/reconnect/reconnect-page.ts";
import { ExpiredPage } from "#pages/shared/expired-page.ts";
import { SignInPage, UsePasskey } from "#pages/sign-in/sign-in-page.ts";
import { ReadEarlier } from "#queries/earlier-events.ts";
import { ReadMessage } from "#queries/read-message.ts";
import { ReadNooks } from "#queries/read-nooks.ts";
import { ReadOutput } from "#queries/read-output.ts";
import { ReadFiles, ReadHistory, ReadPiece, ReadWork, ReadWorkFile } from "#queries/read-work.ts";
import { ReadThread } from "#queries/read-thread.ts";
import { Updates } from "#queries/updates.ts";
import { words } from "#words.ts";

const root = document.getElementById("root");
const { hash, search } = location;

if (!["/setup", "/invite", "/add-device"].includes(location.pathname) && hash !== "") {
  history.replaceState(null, "", location.pathname);
}

const reconnectingAt = (path: string) => {
  const kind = /^\/reconnect\/(.+)$/.exec(path)?.[1];

  return Schema.is(Reconnectable)(kind) ? kind : null;
};

const telegram = "/telegram";

const nookInTelegram = (id: string, address: string, from: "chat" | "group", root: HTMLElement) =>
  Effect.gen(function* () {
    const visit = yield* startVisit(hash, id);

    if (visit === "started") {
      history.replaceState(null, "", address);
      fillTelegram();

      return openNook(id, root, "telegram");
    }
    if (!isInTelegram()) {
      location.replace(address);

      return yield* Effect.never;
    }
    return BrowserHost.mount(
      OpenOutsidePage,
      {
        url: `${location.origin}${address}`,
        opens:
          visit === "needs-app"
            ? "nook-in-app"
            : from === "group" && visit === "stranger"
              ? "groups-nook"
              : "nook",
      },
      root,
    );
  }).pipe(Layer.unwrap);

const openNook = (id: string, root: HTMLElement, within: "browser" | "app" | "telegram") =>
  BrowserHost.mount(NookPage, { id, sealed: "trustedTypes" in window, within }, root);

const page = (root: HTMLElement) => {
  if (location.pathname === "/") {
    document.title = "Lumkin";
    const timeZone = DateTime.zoneMakeLocal().id;
    const enterSends = !matchMedia("(pointer: coarse)").matches;

    return Effect.all([Clock.currentTimeMillis, Router.currentRoute(PageRoute)]).pipe(
      Effect.map(([now, route]) =>
        BrowserHost.mount(
          ThreadPage,
          { route, now, timeZone, enterSends, origin: location.origin },
          root,
        ),
      ),
      Layer.unwrap,
      Layer.provide([
        ReadThread.layer,
        ReadEarlier.layer,
        ReadMessage.layer,
        ReadNooks.layer,
        ReadOutput.layer,
        ReadAgain.layer,
        SendMessage.layer,
        UploadFile.layer,
        StopTurn.layer,
        MarkRead.layer,
        LetGo.layer,
      ]),
      Layer.provide(Updates.layer),
      Layer.provide(
        BrowserRouter.layer({ routes: PageRoute, scroll: false, announce: false, focus: false }),
      ),
    );
  }

  const asking = askAt(location.pathname);

  if (asking !== null) {
    document.title = "Lumkin";

    return BrowserHost.mount(
      AskPage,
      {
        id: asking,
        origin: location.origin,
        cloudflare: hash === "#cloudflare",
        inApp: hash === "#app",
      },
      root,
    );
  }

  if (location.pathname === "/nooks") {
    document.title = words.nooksTitle;

    return BrowserHost.mount(NooksPage, {}, root);
  }

  if (/^\/build(\/|$)/.test(location.pathname)) {
    document.title = "Lumkin";
    document.documentElement.dataset["theme"] = "dark";
    const enterSends = !matchMedia("(pointer: coarse)").matches;

    return Router.currentRoute(BuildRoute).pipe(
      Effect.map((route) => BrowserHost.mount(BuildPage, { route, enterSends }, root)),
      Layer.unwrap,
      Layer.provide([
        ReadWork.layer,
        ReadPiece.layer,
        ReadHistory.layer,
        ReadFiles.layer,
        ReadWorkFile.layer,
        StartPiece.layer,
        SayTo.layer,
        StopWork.layer,
        OpenSite.layer,
        OpenPullRequest.layer,
        DisconnectGitHub.layer,
        GoBackTo.layer,
      ]),
      Layer.provide(Updates.layer),
      Layer.provide(BrowserRouter.layer({ routes: BuildRoute, scroll: false, announce: false })),
    );
  }

  const nook = nookAt(location.pathname);

  if (nook !== null) {
    return openNook(nook, root, hash === "#app" ? "app" : isInTelegram() ? "telegram" : "browser");
  }

  if (location.pathname === telegram || location.pathname.startsWith(`${telegram}/`)) {
    document.title = "Lumkin";
    const inGroup = location.pathname === telegram;
    const address = inGroup ? startedAt(search) : location.pathname.slice(telegram.length) + search;
    const visited = nookAt(address);

    if (visited !== null) {
      return nookInTelegram(visited, address, inGroup ? "group" : "chat", root);
    }
    if (isInTelegram()) {
      const url = `${location.origin}/nooks`;

      return BrowserHost.mount(OpenOutsidePage, { url, opens: "all-nooks" }, root);
    }
    location.replace("/nooks");

    return Layer.empty;
  }

  const live = liveAt(location.pathname);

  if (live !== null) {
    document.title = "Lumkin";

    return BrowserHost.mount(LivePage, { thread: live, decodes: "VideoDecoder" in window }, root);
  }

  const reconnecting = reconnectingAt(location.pathname);

  if (reconnecting !== null) {
    document.title = "Lumkin";

    return BrowserHost.mount(ReconnectPage, { kind: reconnecting }, root);
  }

  if (location.pathname.startsWith("/shared/")) {
    document.title = "Lumkin";

    return BrowserHost.mount(ExpiredPage, {}, root);
  }

  const info = location.pathname.slice(1);

  if (Schema.is(Info)(info)) {
    document.title = infoTitle(info);

    return BrowserHost.mount(InfoPage, { page: info }, root);
  }

  if (location.pathname === "/sign-in") {
    document.title = words.buttonsSignInTo({ name: "Lumkin" });
    const next = new URLSearchParams(location.search).get("next") ?? "";

    return BrowserHost.mount(SignInPage, {}, root).pipe(
      Layer.provide([
        UsePasskey.layer,
        canReturnTo(next) ? OpenThread.layerTo(next) : OpenThread.layer,
      ]),
    );
  }

  if (location.pathname === "/connect-app") {
    document.title = "Lumkin";
    const asked = new URLSearchParams(search);

    return BrowserHost.mount(
      ConnectAppPage,
      { challenge: asked.get("challenge") ?? "", state: asked.get("state") ?? "" },
      root,
    ).pipe(Layer.provide([ApproveApp.layer, ReturnToApp.layer]));
  }

  if (location.pathname === "/mac") {
    document.title = words.macPageTitle;

    return BrowserHost.mount(MacPage, { origin: location.origin }, root).pipe(
      Layer.provide([Follow.layer, OpenThread.layer]),
    );
  }

  if (location.pathname === "/add-device") {
    document.title = words.addDevicePageTitle;

    return BrowserHost.mount(AddDevicePage, { code: hash.slice(1) }, root).pipe(
      Layer.provide([AddDevice.layer, OpenThread.layer]),
    );
  }

  document.title = words.setupTitle;
  const token = hash.slice(1);
  const invited = location.pathname === "/invite";

  return BrowserHost.mount(SetupPage, { token, invited }, root).pipe(
    Layer.provide([CreatePasskey.layer, OpenThread.layer]),
  );
};

if (root !== null) {
  Layer.launch(page(root).pipe(Layer.provide(FetchHttpClient.layer))).pipe(Effect.runFork);
}
