import { Effect, Option } from "effect";

import type { AuthenticationResponse } from "@lumkin/api/login.ts";
import { Members } from "#member/members.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, openAsks } from "#thread/asks.ts";
import { threadIn } from "#thread/threads.ts";
import { IPhoneCodes } from "./iphone-codes.ts";
import { newSession, signedIn } from "./sessions.ts";
import { PasskeyNotVerified } from "./setup.ts";
import { memberSigningIn } from "./sign-in.ts";

const cardIn = Effect.fnUntraced(function* (thread: string, toolCallId: string) {
  const threadId = yield* threadIn(thread);
  const asks = yield* openAsks(threadId);

  return asks.some((ask) => ask.kind === "iphone" && ask.toolCallId === toolCallId)
    ? Option.some(threadId)
    : Option.none();
});

export const linkFor = Effect.fn("iphone.linkFor")(function* (
  publicUrl: URL,
  thread: string,
  toolCallId: string,
  response: typeof AuthenticationResponse.Type,
) {
  const { open } = yield* Members;
  const { codeFor } = yield* IPhoneCodes;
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

export const connectWith = Effect.fn("iphone.connectWith")(function* (code: string) {
  const { open } = yield* Members;
  const card = yield* (yield* IPhoneCodes).take(code);

  if (Option.isNone(card)) {
    return Option.none();
  }
  const { memberId, threadId, toolCallId } = card.value;
  const lumkin = yield* open(memberId);
  const accepted = yield* acceptAsk(threadId, toolCallId, "The owner connected their iPhone.", {
    kind: "iphone",
  }).pipe(Effect.provideContext(lumkin));

  if (!accepted) {
    return Option.none();
  }
  const session = yield* newSession(memberId);

  yield* Effect.provideContext(carryOn(threadId), lumkin);

  return Option.some(session);
}, Effect.scoped);
