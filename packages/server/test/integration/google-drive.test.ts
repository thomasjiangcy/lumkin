import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { everything } from "#google/permissions.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./connections/google-api.ts";
import { type GoogleDriveApi, startGoogleDrive } from "./connections/google-drive-api.ts";
import { startEmulator } from "./emulator.ts";
import {
  eventually,
  type Home,
  inControlFile,
  inDatabase,
  type Person,
  twoPeople,
  using,
} from "./home.ts";
import { lumkinWith } from "./local-workspaces.ts";

const reads = "https://www.googleapis.com/auth/drive.readonly";

const rules = [
  {
    id: "ask",
    match: { textContains: "Read my Drive", hasToolResult: false },
    reply: [
      {
        type: "tool_call",
        name: "settings__request_permission",
        arguments: { service: "google", permission: "read_files" },
      },
    ],
  },
  { id: "done", reply: [{ type: "text", text: "Done." }] },
];

const open = Effect.fnUntraced(function* (home: Home, person: Person) {
  const model = yield* startEmulator(rules);
  const page = yield* using(home, person);

  yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });

  return {
    ...page,
    signIn: Effect.fnUntraced(function* (
      email: string,
      already: ReadonlyArray<string> = everything,
    ) {
      const { location } = yield* page.ask("/connections/google/start");
      const sentBack = yield* consent(location ?? "", email, { already });

      yield* page.ask(`/connections/google/finish?${sentBack.toString()}`);
    }),
    asks: Effect.map(page.events, ({ asks }) => asks),
    lastResult: inDatabase(person, (database) =>
      String(
        database.prepare("select result from tool_call order by rowid desc limit 1").get()?.[
          "result"
        ],
      ),
    ),
    answers: inDatabase(person, (database) =>
      database
        .prepare(
          "select data ->> '$.result' as result from events where type = 'answered' order by seq",
        )
        .all()
        .map(({ result }) => result),
    ),
    said: inDatabase(person, (database) =>
      database
        .prepare("select data ->> '$.content[0].text' as text from events where type = 'sent'")
        .all()
        .map(({ text }) => text),
    ),
  };
});

const withDrive = <A, E>(
  test: (
    people: readonly [Person, Person],
    home: Home,
    drive: () => GoogleDriveApi,
  ) => ReturnType<Parameters<typeof twoPeople<A, E>>[0]>,
) => {
  let drive: GoogleDriveApi;

  return twoPeople(
    (people, home) => test(people, home, () => drive),
    ({ url }) =>
      lumkinWith({
        google: Effect.gen(function* () {
          const api = yield* startGoogleApi(`${url}/connections/google/finish`);
          drive = yield* startGoogleDrive(api.url);
          drive.on = false;

          return googleSetupAt(api.url, undefined, undefined, drive.url);
        }).pipe(Layer.unwrap),
      }),
  );
};

const isOn = "Google Drive is on for this Lumkin now, so carry on with what needed it.";

it.live("asks the person who runs it to turn Drive on, then carries on by itself", () =>
  withDrive(([ana], home, drive) =>
    Effect.gen(function* () {
      const hers = yield* open(home, ana);

      yield* hers.ask("/connections/google/client", client);
      yield* hers.signIn("ana@example.com");
      yield* hers.send("Read my Drive");
      yield* hers.settled(1);

      const [ask, ...others] = yield* hers.asks;
      const page = new URL(ask.page);

      expect(others).toEqual([]);
      expect(ask).toMatchObject({ kind: "google-drive", account: "ana@example.com" });
      expect(Object.fromEntries(page.searchParams)).toEqual({
        apiid:
          "drive.googleapis.com,docs.googleapis.com,sheets.googleapis.com,slides.googleapis.com",
        project: "123456789012",
      });

      drive().on = true;
      yield* hers.settled(2);
      expect(yield* hers.asks).toEqual([]);
      expect(yield* hers.answers).toEqual([isOn]);

      yield* hers.send("Read my Drive");
      yield* hers.settled(3);
      expect(yield* hers.asks).toMatchObject([
        { kind: "permission", account: "ana@example.com", permission: "read_files" },
      ]);
    }),
  ),
);

it.live("asks whoever runs it when someone else needs Drive, and tells both once it's on", () =>
  withDrive(([ana, ben], home, drive) =>
    Effect.gen(function* () {
      const hers = yield* open(home, ana);
      const his = yield* open(home, ben);

      yield* hers.ask("/connections/google/client", client);
      yield* inControlFile(home, (database) => {
        const name = database.prepare("update members set name = ? where id = ?");

        name.run("Ana", ana.id);
        name.run("Ben", ben.id);
      });
      yield* his.signIn("bo@example.com");
      yield* his.send("Read my Drive");
      yield* his.settled(1);

      expect(yield* his.asks).toEqual([]);
      expect(yield* his.lastResult).toContain("Ana runs it, and was just asked to turn it on");
      const [ask, ...others] = yield* eventually(
        Effect.filterOrFail(hers.asks, (asks) => asks.length > 0),
      );
      expect(others).toEqual([]);
      expect(ask).toMatchObject({ kind: "google-drive", neededBy: "Ben" });
      expect(ask).not.toHaveProperty("account");
      yield* eventually(
        Effect.filterOrFail(hers.said, (said) =>
          said.some((text) => String(text).includes(`[Turn it on](${ask.page})`)),
        ),
      );

      yield* his.send("Read my Drive");
      yield* his.settled(2);
      expect(yield* hers.asks).toHaveLength(1);

      drive().on = true;
      yield* his.settled(3);
      expect(yield* his.answers).toEqual([isOn]);
      yield* eventually(Effect.filterOrFail(hers.asks, (asks) => asks.length === 0));
      expect(yield* hers.answers).toEqual(["Google Drive is on for everyone here now."]);
    }),
  ),
);

it.live("finds out that Drive is off once it may read, when Google checks permission first", () =>
  withDrive(([ana], home, drive) =>
    Effect.gen(function* () {
      const hers = yield* open(home, ana);
      drive().checksPermissionFirst = true;

      yield* hers.ask("/connections/google/client", client);
      yield* hers.signIn("ana@example.com");
      yield* hers.send("Read my Drive");
      yield* hers.settled(1);
      expect(yield* hers.asks).toMatchObject([{ kind: "permission", permission: "read_files" }]);

      yield* hers.signIn("ana@example.com", [...everything, reads]);
      yield* hers.send("Read my Drive");
      yield* hers.settled(2);
      expect((yield* hers.asks).map(({ kind }: { readonly kind: string }) => kind)).toContain(
        "google-drive",
      );
    }),
  ),
);
