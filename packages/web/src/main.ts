import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { CreatePasskey, SetupPage } from "./setup-page.ts";

// The token is after `#`, so it never reached the server. Take it out of the address bar and
// history.
const token = location.hash.slice(1);
history.replaceState(null, "", location.pathname);

const root = document.getElementById("root");

if (root !== null) {
  Layer.launch(
    BrowserHost.mount(SetupPage, { token }, root).pipe(
      Layer.provide(CreatePasskey.layer),
      Layer.provide(FetchHttpClient.layer),
    ),
  ).pipe(Effect.runFork);
}
