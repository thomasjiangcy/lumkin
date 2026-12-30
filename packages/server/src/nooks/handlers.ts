import { Effect, Option, Stream } from "effect";
import { HttpMiddleware, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { MemberApi } from "@lumkin/api";
import { NookRefused } from "@lumkin/api/nooks.ts";
import { hashOf } from "#login/links.ts";
import { sessionToken } from "#login/while-signed-in.ts";
import { Member } from "#member/member.ts";
import { personFor } from "#people.ts";
import type { Account } from "#telegram/visits.ts";
import { Updates } from "#updates.ts";
import { ownersLanguage } from "#words.ts";
import { callNook } from "./calls.ts";
import { composePage } from "./compose.ts";
import { NookDatabases } from "./databases.ts";
import { readLook } from "./look.ts";
import { nookInGroup, nooksOpenTo, usableNook } from "./nooks.ts";
import { openedNow } from "./opening.ts";
import { sealed } from "./sealed.ts";
import { liveVersion, recordFailure, versionWith } from "./versions.ts";

const notFound = () => Effect.fail(new HttpApiError.NotFound());

const guestIn = (id: string) =>
  Effect.flatMap(
    openedNow(id),
    Option.match({ onNone: notFound, onSome: ({ guest }) => Effect.succeed(guest) }),
  );

const inNook = <A, E, R>(id: string, work: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const guest = yield* guestIn(id);
    const nook = yield* (
      guest === null ? usableNook(id, (yield* Member).id) : nookInGroup(id, guest.group)
    ).pipe(
      Effect.catchTag("NoSuchNook", notFound),
      Effect.catchIf(
        (error) => error._tag !== "NotFound",
        (error) => Effect.die(error),
      ),
    );
    const { open } = yield* NookDatabases;

    return {
      nook,
      found: yield* Effect.provideService(work, SqlClient.SqlClient, yield* open(id)),
    };
  }).pipe(Effect.scoped);

const asPerson = ({ provider, externalId, name }: Account) =>
  Effect.map(personFor(provider, externalId, name), (id) => ({ id, name }));

export const NookHandlers = HttpApiBuilder.group(MemberApi, "nooks", (handlers) =>
  handlers
    .handle("list", () =>
      Effect.flatMap(Member, ({ id }) => nooksOpenTo(id)).pipe(
        Effect.map((nooks) =>
          nooks.flatMap(({ changedAt, level, owner, ...nook }) =>
            changedAt === null
              ? []
              : [{ ...nook, changedAt, sharedBy: level === "own" ? null : { name: owner } }],
          ),
        ),
        Effect.orDie,
      ),
    )
    .handle("live", ({ params: { id } }) =>
      Effect.gen(function* () {
        const { nook, found } = yield* inNook(id, Effect.orDie(liveVersion()));

        return Option.isNone(found)
          ? yield* notFound()
          : { id, name: nook.name, scene: nook.scene, version: found.value.seq };
      }),
    )
    .handleRaw("page", ({ params: { id, version } }) =>
      Effect.gen(function* () {
        const { nook, found } = yield* inNook(id, Effect.orDie(versionWith(version)));

        if (Option.isNone(found)) {
          return yield* notFound();
        }
        const { files, page } = found.value;
        const html = yield* composePage({
          name: nook.name,
          page,
          css: files["page.css"] ?? "",
          look: yield* Effect.orDie(Effect.fromResult(readLook(files["look.json"] ?? ""))),
          language: yield* Effect.orDie(ownersLanguage),
        });

        return HttpServerResponse.text(html, { contentType: "text/html; charset=utf-8" }).pipe(
          HttpServerResponse.setHeaders(sealed),
        );
      }).pipe(HttpMiddleware.compression()),
    )
    .handle("call", ({ params: { id }, payload: { function: name, input, version } }) =>
      Effect.gen(function* () {
        const guest = yield* guestIn(id);
        const caller = guest === null ? { id: (yield* Member).id } : yield* asPerson(guest.account);
        const { json } = yield* callNook(
          id,
          name,
          input,
          { ...caller, through: "page" },
          { version, group: guest?.group },
        );

        return { value: JSON.parse(json) };
      }).pipe(
        Effect.catchTags({
          NoSuchNook: notFound,
          NewerVersion: () => Effect.fail(new HttpApiError.Conflict()),
          OnlySees: () => Effect.fail(new HttpApiError.Forbidden()),
          NookFailed: ({ message, field = null }) =>
            Effect.fail(new NookRefused({ message, field })),
        }),
        Effect.catchIf(
          (error) =>
            error._tag !== "NotFound" &&
            error._tag !== "Conflict" &&
            error._tag !== "Forbidden" &&
            error._tag !== "NookRefused",
          (error) => Effect.die(error),
        ),
      ),
    )
    .handle("broke", ({ params: { id }, payload: { message } }) =>
      Effect.asVoid(inNook(id, Effect.orDie(recordFailure("page.tsx", message)))),
    )
    .handle("changes", ({ params: { id } }) =>
      Effect.gen(function* () {
        yield* inNook(id, Effect.void);

        const { listen } = yield* Updates;
        const updates = yield* listen(hashOf(yield* sessionToken));
        const changes = updates.pipe(
          Stream.filter((update) => update.type === "nook-changed" && update.nookId === id),
          Stream.map(() => ({ type: "changed" as const })),
        );

        return Stream.concat(
          Stream.make({ type: "listening" as const }),
          Option.isSome(yield* openedNow(id)) ? changes : Stream.empty,
        );
      }),
    ),
);
