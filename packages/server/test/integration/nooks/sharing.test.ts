import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import { Nook } from "@lumkin/api/nooks.ts";
import { Lumkin } from "#cli/serve.ts";
import { Control } from "#control/control.ts";
import { addNook, type Level } from "#nooks/nooks.ts";
import { dataBackThen, goBackTo, publishNook, tryNook } from "#nooks/publishing.ts";
import { MakesNooks } from "#tools/registry.ts";
import { calls, setRules, startEmulator } from "../emulator.ts";
import {
  type Home,
  inControl,
  inDatabase,
  inFile,
  type Person,
  second,
  twoPeople,
  using,
} from "../home.ts";
import { signedInTab, withBrowser } from "./browsing.ts";
import { calling, says } from "./chatting.ts";
import {
  Publishing,
  publishingIn,
  restyled,
  startThings,
  startThingsCalled,
  thingsIn,
  withPlaces,
} from "./publishing-things.ts";
import { things } from "./sample-nook.ts";

const nameNoor = Effect.flatMap(
  Control,
  (control) => control`update members set name = 'Noor' where id = ${second}`,
);

const givenTo = (nookId: string, memberId: string, level: Level) =>
  Effect.flatMap(
    Control,
    (control) => control`
      insert into nook_access (nook_id, member_id, level, created_at)
      values (${nookId}, ${memberId}, ${level}, 0)
      on conflict (nook_id, member_id) do update set level = excluded.level
    `,
  );

const chattingAs = Effect.fnUntraced(function* (home: Home, person: Person) {
  const { url } = yield* startEmulator([{ id: "hi", match: {}, reply: [says("Hi.")] }]);
  const page = yield* using(home, person);
  let turns = 0;

  yield* page.ask("/connections/openai", { url: `${url}/v1`, key: "key", model: "a-model" });

  const does = Effect.fnUntraced(function* (name: string, input: unknown) {
    yield* setRules(url, [
      { id: "did", match: { hasToolResult: true }, reply: [says("Done.")] },
      { id: "does", match: {}, reply: [calling(name, input)] },
    ]);
    yield* page.send("Please.");
    yield* page.settled(++turns);

    return yield* inDatabase(
      person,
      (database) =>
        database
          .prepare(
            `select group_concat(part.value ->> 'text', '') as said
            from events, json_each(data -> 'content') as part
            where events.type = 'tool-finished'
              and thread_id = (select id from threads where main = 1)
            group by seq order by seq desc limit 1`,
          )
          .get()?.["said"],
    );
  });

  return { page, url, does };
});

const makesNooks = () => Lumkin.pipe(Layer.provide(Layer.succeed(MakesNooks, true)));

const writesIn = (home: Home, id: string) =>
  inFile(join(home.root, "nooks", id, "nook.db"), (database) =>
    database.prepare("select member_id, through, function from writes order by seq").all(),
  );

it.live("lets someone do at each level what it says, by every address, and nothing after", () =>
  twoPeople(
    ([me, noor], home) =>
      Effect.gen(function* () {
        const { id, first } = yield* thingsIn(home);
        yield* inControl(home, nameNoor);
        yield* inDatabase(me, (database) =>
          database.exec(
            "insert into identities (id, person_id, provider, external_id, name, created_at) select 'a', id, 'telegram', '1', 'Sam', 0 from people where owner = 1",
          ),
        );
        const mine = yield* chattingAs(home, me);
        const theirs = yield* using(home, noor);
        const share = (level: string) =>
          mine.does("nook__share", { nook: "things", with: "noor", level });
        const call = (name: string, input: Schema.Json) =>
          theirs.ask(`/api/nooks/${id}/calls`, { function: name, input, version: first });
        const outcomes = Effect.gen(function* () {
          const all = yield* Effect.all([
            theirs.ask(`/api/nooks/${id}`),
            theirs.ask(`/api/nooks/${id}/versions/${first}/page`),
            theirs.ask(`/api/nooks/${id}/page-failures`, { message: "Broke" }),
            call("items", { done: false }),
            call("addItem", { title: "Eggs" }),
          ]);

          return all.map(({ status }) => status);
        });
        const listed = Effect.map(theirs.ask("/api/nooks"), ({ text }) =>
          Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Nook)))(text),
        );

        expect(yield* listed).toEqual([]);
        expect(yield* outcomes).toEqual([404, 404, 404, 404, 404]);

        expect(yield* share("see")).toBe(
          "Noor can see what's in it. It's among their nooks now, and their Lumkin can use it too. They haven't been told.",
        );
        expect(yield* listed).toMatchObject([{ id, name: "Things", sharedBy: { name: "Sam" } }]);
        expect(yield* outcomes).toEqual([200, 200, 204, 200, 403]);

        yield* share("use");
        expect(yield* outcomes).toEqual([200, 200, 204, 200, 200]);

        yield* share("change");
        expect(yield* outcomes).toEqual([200, 200, 204, 200, 200]);

        expect(yield* share("")).toBe("Noor can't open Things any more.");
        expect(yield* listed).toEqual([]);
        expect(yield* outcomes).toEqual([404, 404, 404, 404, 404]);
        expect(yield* mine.does("nook__share", { nook: "Things", with: "Ana", level: "use" })).toBe(
          "Nobody here is called Ana. There's Noor.",
        );
      }),
    makesNooks,
  ),
);

it.live("shows each other's changes at once, and closes when the sharing stops", () =>
  twoPeople(
    ([me, noor], home) =>
      Effect.gen(function* () {
        const { id } = yield* thingsIn(home);
        yield* inControl(home, nameNoor);
        const mine = yield* chattingAs(home, me);
        const share = (level: string) =>
          mine.does("nook__share", { nook: "Things", with: "Noor", level });
        const browser = yield* withBrowser;
        const [ours, theirs] = yield* Effect.all([
          signedInTab(browser, home, me.id),
          signedInTab(browser, home, noor.id),
        ]);
        const add = async (tab: typeof ours, title: string) => {
          const page = tab.frameLocator("iframe");

          await page.getByRole("button", { name: "Add" }).click();
          await page.getByRole("textbox", { name: "Name" }).fill(title);
          await page.getByRole("button", { name: "Save" }).click();
        };

        yield* Effect.promise(async () => {
          await theirs.goto(`${home.url}/nooks`);
          await theirs.getByText("No nooks yet").waitFor();
        });
        yield* share("see");
        yield* Effect.promise(async () => {
          await theirs.getByRole("link", { name: "Things" }).click();
          await ours.goto(`${home.url}/nooks/${id}`);
          await theirs.frameLocator("iframe").getByText("Bread").waitFor();
          await add(theirs, "Eggs");
          await theirs
            .frameLocator("iframe")
            .getByText("You can only look at this nook.")
            .waitFor();
          await add(ours, "Rice");
          await theirs.frameLocator("iframe").getByText("Rice").waitFor();
        });
        yield* share("use");
        yield* Effect.promise(async () => {
          await theirs.frameLocator("iframe").getByRole("button", { name: "Save" }).click();
          await ours.frameLocator("iframe").getByText("Eggs").waitFor();
        });
        yield* share("");
        yield* Effect.promise(async () => {
          await theirs.getByText("This nook isn't here any more.").waitFor();
          expect(await theirs.locator("iframe").count()).toBe(0);
          expect(await ours.locator("iframe").count()).toBe(1);
        });
      }),
    makesNooks,
  ),
);

it.live("leaves sharing, deleting and keeping it up to date to its owner", () =>
  twoPeople(
    ([, noor], home) =>
      Effect.gen(function* () {
        const { id } = yield* thingsIn(home);
        const theirs = yield* chattingAs(home, noor);
        const script = (code: string) => theirs.does("codemode", { code });
        const tried = Effect.gen(function* () {
          return [
            yield* theirs.does("nook__delete", { nook: "Things" }),
            yield* theirs.does("nook__keep_updated", { nook: "Things", what: "All" }),
            yield* theirs.does("nook__share", { nook: "Things", with: "Ana", level: "see" }),
          ];
        });
        const onlyTheirs = Array.from(
          { length: 3 },
          () => "Only its owner can do that with Things.",
        );
        const cantChange =
          "Things can only be changed by its owner and whoever they let change it. What's in it is another matter.";

        yield* inControl(home, givenTo(id, second, "see"));
        expect(yield* tried).toEqual(onlyTheirs);
        expect(yield* theirs.does("nook__go_back", { nook: "Things" })).toBe(cantChange);
        expect(yield* theirs.does("nook__make", { nook: "Things", brief: "Red." })).toBe(
          cantChange,
        );
        expect(yield* script("return Object.keys(things);")).toBe(
          '[Returned]\n[\n  "items",\n  "item"\n]',
        );

        yield* inControl(home, givenTo(id, second, "use"));
        expect(yield* tried).toEqual(onlyTheirs);
        expect(yield* theirs.does("nook__go_back", { nook: "Things" })).toBe(cantChange);
        expect(yield* theirs.does("nook__make", { nook: "Things", brief: "Red." })).toBe(
          cantChange,
        );
        yield* script('await things.addItem({ title: "Jam" });');
        const asked = JSON.stringify((yield* calls(theirs.url)).at(-1).messages);
        expect(asked).toContain("Other people write in it too");
        expect(asked).toContain("shares with them, Things");

        yield* inControl(home, givenTo(id, second, "change"));
        expect(yield* tried).toEqual(onlyTheirs);
        expect(yield* theirs.does("nook__go_back", { nook: "Things" })).toMatch(
          /^1: Made it \(.*, by whoever set up this Lumkin\)\. In use\.$/,
        );
        expect(yield* theirs.does("nook__make", { nook: "Things", brief: "Red." })).toMatch(
          /^Things is being worked on in thread /,
        );
      }),
    makesNooks,
  ),
);

it.live("keeps someone's own names in scripts when a shared nook has the same one", () =>
  twoPeople(([me, noor], home) =>
    Effect.gen(function* () {
      const { id, first } = yield* thingsIn(home);
      yield* inControl(home, givenTo(id, second, "use"));
      const own = yield* Effect.gen(function* () {
        const id = yield* addNook({
          ownerId: second,
          name: "Things",
          identifier: "things",
          about: "Noor's things",
          scene: "resting",
        });
        yield* publishNook(id, second, { ...restyled(first), basedOn: undefined });
        return id;
      }).pipe(Effect.provide(publishingIn(home.root)), Effect.scoped);
      const theirs = yield* chattingAs(home, noor);

      expect(own).not.toBe(id);
      expect(me.id).not.toBe(noor.id);
      expect(
        yield* theirs.does("codemode", {
          code: "return [(await things.items({ done: false })).length, (await sharedThings.items({ done: false })).length];",
        }),
      ).toBe("[Returned]\n[\n  0,\n  2\n]");
    }),
  ),
);

it.live("lets only those who may change it try, publish and go back", () =>
  Effect.gen(function* () {
    const { id, ownerId, first } = yield* startThings;
    const later = yield* publishNook(id, ownerId, withPlaces(first));
    yield* Effect.flatMap(
      Control,
      (control) =>
        control`insert into members (id, name, created_at) values (${second}, 'Noor', 0)`,
    );
    const tag = ({ _tag }: { readonly _tag: string }) => _tag;
    const refused = Effect.all([
      Effect.map(Effect.flip(tryNook(id, second, { files: things })), tag),
      Effect.map(Effect.flip(publishNook(id, second, restyled(later))), tag),
      Effect.map(Effect.flip(dataBackThen(id, second, first)), tag),
      Effect.map(Effect.flip(goBackTo(id, second, first, { withData: true })), tag),
    ]);
    const all = ["NoSuchNook", "NoSuchNook", "NoSuchNook", "NoSuchNook"];

    expect(yield* refused).toEqual(all);
    yield* givenTo(id, second, "see");
    expect(yield* refused).toEqual(all);
    yield* givenTo(id, second, "use");
    expect(yield* refused).toEqual(all);

    yield* givenTo(id, second, "change");
    const theirs = yield* publishNook(id, second, {
      ...restyled(later),
      files: { ...withPlaces(later).files, "page.css": ".rows { margin-top: 1rem; }\n" },
    });
    expect(theirs).toBe(later + 1);
    yield* goBackTo(id, second, later, { withData: false });
  }).pipe(Effect.scoped, Effect.provide(Publishing)),
);

it.live("keeps who made each change to what's in it", () =>
  twoPeople(([me, noor], home) =>
    Effect.gen(function* () {
      const { id, first } = yield* startThingsCalled("Things").pipe(
        Effect.provide(publishingIn(home.root)),
        Effect.scoped,
      );
      yield* inControl(home, givenTo(id, second, "use"));

      for (const person of [me, noor]) {
        const page = yield* using(home, person);
        yield* page.ask(`/api/nooks/${id}/calls`, {
          function: "addItem",
          input: { title: "Eggs" },
          version: first,
        });
        yield* page.ask(`/api/nooks/${id}/calls`, {
          function: "items",
          input: { done: false },
          version: first,
        });
      }
      expect(yield* writesIn(home, id)).toEqual([
        { member_id: me.id, through: "page", function: "addItem" },
        { member_id: noor.id, through: "page", function: "addItem" },
      ]);
    }),
  ),
);
