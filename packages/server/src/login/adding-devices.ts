import { Effect, Option } from "effect";

import type { AuthenticationResponse, RegistrationResponse } from "@lumkin/api/login.ts";
import type { Connected } from "@lumkin/api/providers.ts";
import { deviceName } from "@lumkin/words/devices.ts";
import { en } from "@lumkin/words/en.ts";
import { Control } from "#control/control.ts";
import { nameOf } from "#control/members.ts";
import { Members } from "#member/members.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, openAsks } from "#thread/asks.ts";
import { threadIn } from "#thread/threads.ts";
import { DeviceCodes } from "./device-codes.ts";
import { deviceFrom } from "./devices.ts";
import { addingLinkWith, useAddingLink } from "./links.ts";
import {
  creationOptions,
  PasskeyNotVerified,
  savePasskey,
  verifiedPasskey,
} from "./new-passkeys.ts";
import { signedIn } from "./sessions.ts";
import { LinkNotUsable } from "./setup.ts";
import { memberSigningIn } from "./sign-in.ts";
import { newSignIn } from "./signing-in.ts";

const isOpen = (threadId: string, toolCallId: string) =>
  Effect.map(openAsks(threadId), (asks) =>
    asks.some((ask) => ask.kind === "ios" && ask.toolCallId === toolCallId),
  );

export const linkFor = Effect.fn("login.linkFor")(function* (
  publicUrl: URL,
  thread: string,
  toolCallId: string,
  response: typeof AuthenticationResponse.Type,
) {
  const { open } = yield* Members;
  const { codeFor } = yield* DeviceCodes;
  const { memberId } = yield* memberSigningIn(publicUrl, response);

  if (!Option.contains(yield* signedIn, memberId)) {
    return yield* new PasskeyNotVerified();
  }
  const threadId = yield* Effect.gen(function* () {
    const threadId = yield* threadIn(thread);

    return (yield* isOpen(threadId, toolCallId)) ? Option.some(threadId) : Option.none();
  }).pipe(Effect.provideContext(yield* open(memberId)));

  if (Option.isNone(threadId)) {
    return Option.none();
  }
  const { code, expiresAt } = yield* codeFor({ memberId, threadId: threadId.value, toolCallId });

  return Option.some({ url: new URL(`/add-device#${code}`, publicUrl).href, expiresAt });
}, Effect.scoped);

const cardWith = Effect.fnUntraced(function* (code: string) {
  const { open } = yield* Members;
  const card = yield* (yield* DeviceCodes).find(code);

  if (Option.isNone(card)) {
    return yield* new LinkNotUsable();
  }
  const { memberId, threadId, toolCallId } = card.value;

  if (!(yield* Effect.provideContext(isOpen(threadId, toolCallId), yield* open(memberId)))) {
    return yield* new LinkNotUsable();
  }
  return card.value;
}, Effect.scoped);

const joinWith = Effect.fnUntraced(function* <E, R>(
  code: string,
  result: string,
  connected: typeof Connected.Type,
  signIn: (memberId: string) => Effect.Effect<string, E, R>,
) {
  const { open } = yield* Members;
  const card = yield* (yield* DeviceCodes).take(code);

  if (Option.isNone(card)) {
    return yield* new LinkNotUsable();
  }
  const { memberId, threadId, toolCallId } = card.value;
  const lumkin = yield* open(memberId);
  const accepted = yield* acceptAsk(threadId, toolCallId, result, connected).pipe(
    Effect.provideContext(lumkin),
  );

  if (!accepted) {
    return yield* new LinkNotUsable();
  }
  const session = yield* signIn(memberId);

  yield* Effect.provideContext(carryOn(threadId), lumkin);

  return session;
}, Effect.scoped);

export const connectApp = Effect.fn("login.connectApp")((code: string, userAgent?: string) =>
  joinWith(code, "The owner connected the Lumkin app.", { kind: "ios" }, (memberId) =>
    newSignIn(memberId, userAgent),
  ),
);

export const addingOptions = Effect.fn("login.addingOptions")(function* (
  publicUrl: URL,
  code: string,
) {
  const link = yield* addingLinkWith(code);
  const { memberId } = Option.isSome(link) ? link.value : yield* cardWith(code);

  return yield* creationOptions(publicUrl, memberId, (yield* nameOf(memberId)) ?? "owner");
});

const signInByLink = Effect.fnUntraced(function* (
  token: string,
  passkey: Effect.Success<ReturnType<typeof verifiedPasskey>>,
  userAgent?: string,
) {
  const control = yield* Control;
  const memberId = yield* control.withTransaction(
    Effect.gen(function* () {
      const link = yield* useAddingLink(token);

      if (Option.isNone(link)) {
        return yield* new LinkNotUsable();
      }
      yield* savePasskey(link.value.memberId, passkey, "confirmed", userAgent);

      return link.value.memberId;
    }),
  );

  return yield* newSignIn(memberId, userAgent, passkey.id);
});

export const addDevice = Effect.fn("login.addDevice")(function* (
  publicUrl: URL,
  code: string,
  response: typeof RegistrationResponse.Type,
  userAgent?: string,
) {
  const byLink = Option.isSome(yield* addingLinkWith(code));

  if (!byLink) {
    yield* cardWith(code);
  }
  const passkey = yield* verifiedPasskey(publicUrl, response);

  if (byLink) {
    return yield* signInByLink(code, passkey, userAgent);
  }
  const device = deviceFrom(userAgent);

  return yield* joinWith(
    code,
    `The owner signed in on another device, with a passkey of its own: ${deviceName(en, device)}.`,
    { kind: "device", device },
    (memberId) =>
      Effect.andThen(
        savePasskey(memberId, passkey, "unconfirmed", userAgent),
        newSignIn(memberId, userAgent, passkey.id),
      ),
  );
});
