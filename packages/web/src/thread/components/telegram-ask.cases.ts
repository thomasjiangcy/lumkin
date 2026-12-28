import { Case } from "@effect/ui/testing";

import { TelegramAskNoDeps } from "./telegram-ask.ts";

const props = {
  id: "ask-call-telegram",
  thread: "main" as const,
  toolCallId: "call-telegram",
  reconnecting: null,
};
const reconnectProps = { ...props, reconnecting: "lumkin_home_bot" };
const typed = {
  step: "token" as const,
  token: "8412093317:AAHq2vXf9kLm3pR7sT1uW5yZ0bC4dE6gJ8",
  largeFiles: "closed" as const,
  appId: "",
  appHash: "",
  connecting: false,
  connected: false,
  declining: false,
  failure: null,
  replacing: null,
  pairing: null,
};
const replacing = { ...typed, token: "", replacing: "lumkin_home_bot" };
const pairing = {
  username: "lumkin_home_bot",
  groupPrivacy: false,
  link: { url: "https://t.me/lumkin_home_bot?start=Zx8mQ2", expiresAt: 4102444800000 },
  opened: false,
  expired: false,
};
const started = {
  ...pairing,
  username: "lumkin_family_bot",
  link: { ...pairing.link, url: "https://t.me/lumkin_family_bot?start=Qa7nW4" },
};
const pair = { ...typed, token: "", pairing };

const appKey = { appId: "2840917", appHash: "6f1c09b2e4a87d3355c0e1f7a9b4d220" };

export const TelegramAskCases = Case.make(TelegramAskNoDeps, {
  unread: { props, model: { ...typed, token: "", step: "unread" } },
  ready: { props, model: { ...typed, token: "" } },
  typed: { props, model: typed },
  "large-files": { props, model: { ...typed, token: "", largeFiles: "open" } },
  "large-files-typed": { props, model: { ...typed, largeFiles: "open", ...appKey } },
  "large-files-refused": {
    props,
    model: { ...typed, largeFiles: "open", ...appKey, failure: "key-refused" },
  },
  "large-files-on": { props, model: { ...typed, token: "", largeFiles: "on" } },
  connecting: { props, model: { ...typed, connecting: true } },
  refused: { props, model: { ...typed, failure: "refused" } },
  unavailable: { props, model: { ...typed, failure: "unavailable" } },
  failed: { props, model: { ...typed, failure: "failed" } },
  connected: { props, model: { ...typed, token: "", connected: true } },
  declining: { props, model: { ...typed, token: "", declining: true } },
  pair: { props, model: pair },
  "pair-group-privacy": { props, model: { ...pair, pairing: { ...pairing, groupPrivacy: true } } },
  "pair-opened": { props, model: { ...pair, pairing: { ...pairing, opened: true } } },
  "pair-expired": { props, model: { ...pair, pairing: { ...pairing, expired: true } } },
  "pair-failed": {
    props,
    model: { ...pair, pairing: { ...pairing, link: null }, failure: "failed" },
  },
  replace: { props, model: replacing },
  reconnect: { props: reconnectProps },
  "replace-typed": { props, model: { ...replacing, token: typed.token } },
  "replace-connecting": {
    props,
    model: { ...replacing, token: typed.token, connecting: true },
  },
  "replace-start": { props, model: { ...pair, replacing: "lumkin_home_bot", pairing: started } },
  "replace-start-opened": {
    props,
    model: { ...pair, replacing: "lumkin_home_bot", pairing: { ...started, opened: true } },
  },
});
