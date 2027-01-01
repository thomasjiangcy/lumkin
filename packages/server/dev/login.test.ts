import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { Control } from "#control/control.ts";
import { operatorId } from "#control/members.ts";
import { dataDirectory } from "#data-directory.ts";
import { memberWith } from "#login/sessions.ts";
import { NewDatabase } from "../test/integration/new-database.ts";
import { loginLink } from "./login.ts";

it.live("a private localhost link issues one ordinary session for an existing dev owner", () =>
  Effect.gen(function* () {
    const control = yield* Control;
    const filename = join(yield* dataDirectory, "control.db");
    yield* Effect.promise(() => expect(loginLink(filename)).rejects.toThrow("owner"));
    yield* control`insert into passkeys ${control.insert({
      credential_id: "owner",
      member_id: yield* operatorId,
      public_key: new Uint8Array([0]),
      counter: 0,
      transports: "[]",
      created_at: 0,
    })}`;

    const { url, server } = yield* Effect.promise(() => loginLink(filename));
    yield* Effect.addFinalizer(() => Effect.sync(() => server.close()));
    const token = yield* Effect.promise(async () => {
      const key = url.hash.slice(1);
      const post = (origin: string, secret: string) =>
        fetch(url.origin, {
          method: "POST",
          headers: { origin, authorization: "Bearer " + secret },
        });
      const page = await fetch(url.origin);
      expect(page.headers.has("set-cookie")).toBe(false);
      expect(await page.text()).not.toContain(key);
      expect((await post("https://elsewhere.example", key)).status).toBe(403);
      expect((await post(url.origin, "incorrect")).status).toBe(403);

      const signedIn = await post(url.origin, key);
      expect(signedIn.status).toBe(204);
      const cookie = signedIn.headers.get("set-cookie") ?? "";
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/Secure/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(server.listening).toBe(false);
      return /^__Host-lumkin_session=([^;]+)/.exec(cookie)?.[1] ?? "";
    });
    expect(yield* memberWith(token)).toEqual(Option.some(yield* operatorId));
    expect(yield* control`select 1 from sessions`).toHaveLength(1);
    expect(yield* control`select credential_id from passkeys`).toEqual([
      { credential_id: "owner" },
    ]);
  }).pipe(Effect.scoped, Effect.provide(NewDatabase)),
);
