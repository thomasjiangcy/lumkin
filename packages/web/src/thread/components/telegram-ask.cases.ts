import { Case } from "@effect/ui/testing";

import { TelegramAskNoDeps } from "./telegram-ask.ts";

const props = {
  id: "ask-call-telegram",
  thread: "main" as const,
  toolCallIds: ["call-telegram"],
  bot: null,
  paired: false,
  reconnecting: false,
};
const replaceProps = { ...props, bot: "lumkin_home_bot", paired: true };
const reconnectProps = { ...props, bot: "lumkin_home_bot", paired: true, reconnecting: true };
const typed = {
  step: "token" as const,
  token: "8412093317:AAHq2vXf9kLm3pR7sT1uW5yZ0bC4dE6gJ8",
  connecting: false,
  connected: false,
  declining: false,
  failure: null,
  username: null,
  link: null,
  expiresAt: 0,
  opened: false,
  expired: false,
  replacing: null,
};
const replacing = { ...typed, token: "", replacing: "lumkin_home_bot" };
const pairing = {
  ...typed,
  step: "pair" as const,
  token: "",
  username: "lumkin_home_bot",
  link: "https://t.me/lumkin_home_bot?start=Zx8mQ2",
  expiresAt: 4102444800000,
};

export const TelegramAskCases = Case.make(TelegramAskNoDeps, {
  ready: { props },
  typed: { props, model: typed },
  connecting: { props, model: { ...typed, connecting: true } },
  refused: { props, model: { ...typed, failure: "refused" } },
  unavailable: { props, model: { ...typed, failure: "unavailable" } },
  failed: { props, model: { ...typed, failure: "failed" } },
  connected: { props, model: { ...typed, token: "", connected: true } },
  declining: { props, model: { ...typed, token: "", declining: true } },
  pair: { props, model: pairing },
  "pair-opened": { props, model: { ...pairing, opened: true } },
  "pair-expired": { props, model: { ...pairing, expired: true } },
  "pair-failed": { props, model: { ...pairing, link: null, failure: "failed" } },
  replace: { props: replaceProps },
  reconnect: { props: reconnectProps },
  "replace-typed": { props: replaceProps, model: { ...replacing, token: typed.token } },
  "replace-connecting": {
    props: replaceProps,
    model: { ...replacing, token: typed.token, connecting: true },
  },
  "replace-start": {
    props: replaceProps,
    model: {
      ...pairing,
      replacing: "lumkin_home_bot",
      username: "lumkin_family_bot",
      link: "https://t.me/lumkin_family_bot?start=Qa7nW4",
    },
  },
  "replace-start-opened": {
    props: replaceProps,
    model: {
      ...pairing,
      replacing: "lumkin_home_bot",
      username: "lumkin_family_bot",
      link: "https://t.me/lumkin_family_bot?start=Qa7nW4",
      opened: true,
    },
  },
});
