import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { chromium } from "playwright-core";

import { fieldsOf } from "#browser/fields.ts";

const shown = `<body style="margin: 0; height: 3000px">
  <form>
    <label>Email <input type="email" name="who" autocomplete="username"></label>
    <label>Password <input id="password" type="password"></label>
    <label>Code <input autocomplete="one-time-code" maxlength="6"></label>
    <label>Day <input type="date"></label>
    <label>Party <select><option>Two</option><option disabled>Four</option><option>Six</option></select></label>
    <textarea aria-label="Note">one</textarea>
    <div aria-label="Story" contenteditable="true" style="height: 30px">Once</div>
    <input type="checkbox"><input readonly value="fixed"><input type="hidden" value="x">
  </form>
  <div style="position: relative; height: 40px">
    <input aria-label="Covered"><div style="position: absolute; inset: 0; background: white"></div>
  </div>
  <iframe style="border: 0" srcdoc="<input aria-label='Card' autocomplete='cc-number'>"></iframe>
  <input aria-label="Below" style="position: absolute; top: 2500px">
</body>`;

const opened = Effect.gen(function* () {
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.launch()),
    (browser) => Effect.promise(() => browser.close()),
  );
  const page = yield* Effect.promise(() => browser.newPage());

  yield* Effect.promise(() => page.setContent(shown));

  return page;
});

it.live("finds the fields someone can see, and says nothing of what's in a secret one", () =>
  Effect.gen(function* () {
    const page = yield* opened;
    const fields = fieldsOf();
    const found = yield* Effect.promise(() => fields.on(page, 2));

    expect(found.map(({ label, kind }) => [label, kind])).toEqual([
      ["Email", "email"],
      ["Password", "password"],
      ["Code", "text"],
      ["Day", "date"],
      [expect.stringContaining("Party"), "select"],
      ["Note", "textarea"],
      ["Story", "textarea"],
      ["Card", "text"],
    ]);
    expect(found[4]).toMatchObject({
      value: "0",
      choices: [
        { label: "Two", isOff: false },
        { label: "Four", isOff: true },
        { label: "Six", isOff: false },
      ],
    });
    const [email] = found;
    const box = yield* Effect.promise(() => page.getByLabel("Email").boundingBox());
    expect(email).toMatchObject({ x: (box?.x ?? 0) * 2, width: (box?.width ?? 0) * 2 });

    yield* Effect.promise(async () => {
      await page.getByLabel("Password").fill("hunter22");
      await page.locator("#password").evaluate((field) => field.setAttribute("type", "text"));
    });
    const after = yield* Effect.promise(() => fields.on(page, 1));
    expect(after[1]).toMatchObject({ label: "Password", value: null, isEmpty: false });
    expect(yield* Effect.promise(() => fields.secrets(page))).toEqual(new Set(["hunter22"]));
  }).pipe(Effect.scoped),
);

it.live("puts what they type into the page, in every kind of field", () =>
  Effect.gen(function* () {
    const page = yield* opened;
    const fields = fieldsOf();
    const found = yield* Effect.promise(() => fields.on(page, 1));
    const write = (label: string, ...texts: ReadonlyArray<string>) =>
      Effect.promise(async () => {
        const id = found.find((field) => field.label.startsWith(label))?.id ?? expect.fail(label);

        for (const text of texts) {
          await fields.write(page, id, text);
        }
      });

    yield* write("Email", "a", "ad", "ada@example.com", "ada@example.co", "bob@example.com");
    yield* write("Day", "2027-02-03");
    yield* write("Party", "2");
    yield* write("Note", "one two 👨‍👩‍👧", "one two ", "one", "one\ntwo");
    yield* write("Story", "Once more 中文");
    yield* write("Card", "4242");

    const now = yield* Effect.promise(() => fields.on(page, 1));
    expect(now.map(({ value, isEmpty }) => [value, isEmpty])).toEqual([
      ["bob@example.com", false],
      [null, true],
      [null, true],
      ["2027-02-03", false],
      ["2", false],
      ["one\ntwo", false],
      ["Once more 中文", false],
      [null, false],
    ]);
    expect(now.find(({ isFocused }) => isFocused)?.label).toBe("Card");
  }).pipe(Effect.scoped),
);
