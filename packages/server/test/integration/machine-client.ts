import { Effect } from "effect";
import { Socket } from "effect/socket";

import { answer } from "#machines/keys.ts";
import { FromLumkin, FromMachine, type Hello, over, path } from "#machines/protocol.ts";
import { version } from "#version.ts";

export const facts = { version, os: "linux", osVersion: "Debian 13", arch: "x64" } as const;

export const connectTo = Effect.fnUntraced(function* (address: string) {
  return yield* over(yield* Socket.makeWebSocket(`${address}${path}`), FromLumkin, FromMachine);
});

export const greetAt = Effect.fnUntraced(function* (
  address: string,
  key: string,
  about: Partial<Pick<typeof Hello.Type, "facts" | "join">>,
  origin: string,
) {
  const { receive, send } = yield* connectTo(address);
  const [first] = yield* receive;
  const challenge = first.type === "challenge" ? first.challenge : "";

  yield* send({ type: "hello", ...answer(key, origin, challenge), facts, ...about });

  const [admission] = yield* receive;

  return { admission, receive, send };
});
