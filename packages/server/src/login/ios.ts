import { Effect, Option } from "effect";

import type { AuthenticationResponse } from "@lumkin/api/login.ts";
import { Members } from "#member/members.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, openAsks } from "#thread/asks.ts";
import { threadIn } from "#thread/threads.ts";
import { IOSCodes } from "./ios-codes.ts";
import { newSignIn } from "./signing-in.ts";
import { signedIn } from "./sessions.ts";
import { PasskeyNotVerified } from "./setup.ts";
import { memberSigningIn } from "./sign-in.ts";

const cardIn = Effect.fnUntraced(function* (thread: string, toolCallId: string) {
  const threadId = yield* threadIn(thread);
  const asks = yield* openAsks(threadId);

  return asks.some((ask) => ask.kind === "ios" && ask.toolCallId === toolCallId)
    ? Option.some(threadId)
    : Option.none();
});

export const linkFor = Effect.fn("ios.linkFor")(function* (
  publicUrl: URL,
  thread: string,
  toolCallId: string,
  response: typeof AuthenticationResponse.Type,
) {
  const { open } = yield* Members;
  const { codeFor } = yield* IOSCodes;
  const memberId = yield* memberSigningIn(publicUrl, response);

  if (!Option.contains(yield* signedIn, memberId)) {
    return yield* new PasskeyNotVerified();
  }
  const card = yield* Effect.provideContext(cardIn(thread, toolCallId), yield* open(memberId));

  if (Option.isNone(card)) {
    return Option.none();
  }
  const { code, expiresAt } = yield* codeFor({ memberId, threadId: card.value, toolCallId });

  return Option.some({ url: new URL(`/#${code}`, publicUrl).href, expiresAt });
}, Effect.scoped);

export const connectWith = Effect.fn("ios.connectWith")(function* (
  code: string,
  userAgent?: string,
) {
  const { open } = yield* Members;
  const card = yield* (yield* IOSCodes).take(code);

  if (Option.isNone(card)) {
    return Option.none();
  }
  const { memberId, threadId, toolCallId } = card.value;
  const lumkin = yield* open(memberId);
  const accepted = yield* acceptAsk(threadId, toolCallId, "The owner connected the Lumkin app.", {
    kind: "ios",
  }).pipe(Effect.provideContext(lumkin));

  if (!accepted) {
    return Option.none();
  }
  const session = yield* newSignIn(memberId, userAgent);

  yield* Effect.provideContext(carryOn(threadId), lumkin);

  return Option.some(session);
}, Effect.scoped);
