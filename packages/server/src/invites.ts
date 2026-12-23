import { Effect, Layer, Option, Redacted, Semaphore } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { type Invite, inviteWith, makeInvite } from "#control/invites.ts";
import { isOperator } from "#control/members.ts";
import { publicUrl } from "#login/public-url.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { SecretStore } from "#secrets/store.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, askById, openCards } from "#thread/asks.ts";
import { threadIn } from "#thread/threads.ts";

const secretFor = (askId: string) => `invite:${askId}`;

const tokenFor = Effect.fn("invites.tokenFor")(function* (askId: string, name: string) {
  const secrets = yield* SecretStore;
  const known = yield* secrets.get(secretFor(askId));

  if (Option.isSome(known)) {
    const token = Redacted.value(known.value);
    const invite = yield* inviteWith(token);

    if (Option.isSome(invite)) {
      return { token, expiresAt: invite.value.expiresAt };
    }
  }
  const made = yield* makeInvite(askId, name);

  yield* secrets.set(secretFor(askId), Redacted.make(made.token));

  return made;
});

const linkFor = Effect.fn("invites.linkFor")(function* (
  thread: string,
  toolCallId: string,
  origin: URL,
) {
  const card = (yield* openCards(yield* threadIn(thread))).find(
    ({ ask }) => ask.toolCallId === toolCallId,
  );

  if (card?.ask.kind !== "invite" || !(yield* isOperator)) {
    return Option.none();
  }
  const { token, expiresAt } = yield* tokenFor(card.ask.id, card.ask.name);

  return Option.some({ url: new URL(`/invite#${token}`, origin).href, expiresAt });
});

export const InviteHandlers = HttpApiBuilder.group(
  MemberApi,
  "invites",
  Effect.fn(function* (handlers) {
    const origin = yield* publicUrl;
    const secrets = yield* SecretStore;
    const oneAtATime = yield* Semaphore.make(1);

    return handlers.handle("link", ({ params: { id, toolCallId } }) =>
      Effect.flatMap(
        linkFor(id, toolCallId, origin).pipe(
          (link) => oneAtATime.withPermit(link),
          Effect.provideService(SecretStore, secrets),
          Effect.orDie,
        ),
        Option.match({
          onNone: () => Effect.fail(new HttpApiError.NotFound()),
          onSome: Effect.succeed,
        }),
      ),
    );
  }),
).pipe(Layer.provide(LocalSecrets.layer));

export const isWaitingFor = Effect.fn("invites.isWaitingFor")(function* ({ askId }: Invite) {
  return Option.isSome(yield* askById(askId));
});

export const joined = Effect.fn("invites.joined")(function* ({ askId, name }: Invite) {
  const card = yield* askById(askId);

  if (Option.isSome(card)) {
    const { thread, ask } = card.value;

    yield* acceptAsk(
      thread,
      ask.toolCallId,
      `${name} joined, and has a Lumkin of their own here. Neither of you can see the other's.`,
      { kind: "invite", name },
    );
    yield* carryOn(thread);
  }
});
