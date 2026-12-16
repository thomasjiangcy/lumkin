import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { dataDirectory } from "#database/database.ts";
import { isSession } from "#login/sessions.ts";
import { NewDatabase } from "../test/integration/new-database.ts";
import { loginLink } from "./login.ts";

it.live("a private localhost link issues one ordinary session for an existing dev owner", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const filename = join(yield* dataDirectory, "lumkin.db");
    yield* Effect.promise(() => expect(loginLink(filename)).rejects.toThrow("owner"));
    yield* sql`insert into passkeys values ('owner', X'00', 0, '[]', 0)`;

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
    expect(yield* isSession(token)).toBe(true);
    expect(yield* sql`select 1 from sessions`).toHaveLength(1);
    expect(yield* sql`select credential_id from passkeys`).toEqual([{ credential_id: "owner" }]);
  }).pipe(Effect.scoped, Effect.provide(NewDatabase)),
);
