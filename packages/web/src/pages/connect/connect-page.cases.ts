import { Case } from "@effect/ui/testing";
import { Layer, Stream } from "effect";
import { FetchHttpClient } from "effect/http";

import type { ConnectionState } from "@lumkin/api";
import { ReadConnection } from "#queries/read-connection.ts";
import { ConnectPageNoDeps } from "./connect-page.ts";

const showing = (state: typeof ConnectionState.Type) =>
  Layer.merge(
    ReadConnection.toLayer(() => Stream.concat(Stream.make(state), Stream.never)),
    FetchHttpClient.layer,
  );

export const ConnectPageCases = Case.make(ConnectPageNoDeps, {
  model: {
    props: { name: "model", origin: "https://lumkin.example" },
    layer: showing({ _tag: "model", providers: ["chatgpt_plan"] }),
  },
  search: {
    props: { name: "search", origin: "https://lumkin.example" },
    layer: showing({ _tag: "search", connected: false }),
  },
  google: {
    props: { name: "google", origin: "https://lumkin.example" },
    layer: showing({ _tag: "google", clientSaved: false, accounts: 0 }),
  },
  "google-adding": {
    props: { name: "google", origin: "https://lumkin.example" },
    layer: showing({ _tag: "google", clientSaved: true, accounts: 1 }),
  },
  telegram: {
    props: { name: "telegram", origin: "https://lumkin.example" },
    layer: showing({ _tag: "telegram", bot: null, paired: false }),
  },
  connected: {
    props: { name: "google", origin: "https://lumkin.example" },
    model: { first: { _tag: "google", clientSaved: true, accounts: 0 }, connected: false },
    layer: showing({ _tag: "google", clientSaved: true, accounts: 1 }),
  },
});
