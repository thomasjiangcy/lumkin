import { expect, it } from "@effect/vitest";
import { Effect, Fiber, FileSystem, Layer, Schema, Stream } from "effect";
import { flameBody } from "@lumkin/api/flame.ts";
import { Worn } from "@lumkin/api/appearance.ts";
import { HttpClient } from "effect/http";

import { appearanceSection } from "#appearance/appearance.ts";
import { coloursFrom } from "#appearance/colours.ts";
import { readAppearance, updateAppearance } from "#tools/update-appearance.ts";
import { Updates } from "#updates.ts";
import { type Drawing, places } from "#appearance/drawing.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { straw, stripes, sunglasses, svg, wings } from "./clothes.ts";
import { main } from "./new-database.ts";
import { ServedLumkin } from "./one-person.ts";

const TestServer = SignedInAsOwner.pipe(Layer.provideMerge(ServedLumkin));

const change = (args: (typeof updateAppearance.parameters)["Type"]) =>
  updateAppearance.run(args, { threadId: main, callId: "call" });

const said = (text: string) => [{ type: "text", text }];

const seen = Effect.flatMap(HttpClient.get("/threads/main/events"), ({ json }) => json);

const pageStyle = HttpClient.get("/").pipe(
  Effect.flatMap(({ text }) => text),
  Effect.map((html) => /<html lang="en"(.*?)>/.exec(html)?.[1]),
);

it.live("changes its name and colour when asked, tells the pages, and can go back", () =>
  Effect.gen(function* () {
    const { listen } = yield* Updates;
    const heard = yield* Stream.runHead(yield* listen("session")).pipe(Effect.forkScoped);

    expect(yield* seen).toMatchObject({ appearance: { name: null, colours: null, worn: null } });
    expect(yield* appearanceSection).toEqual([]);

    expect(yield* change({ name: "Ember", colour: "#3F8F5B" })).toEqual(
      said(
        "You're now Ember, in #3f8f5b, wearing nothing. Before: Lumkin, in the usual coral, wearing nothing.",
      ),
    );
    expect(yield* Fiber.join(heard)).toMatchObject({ value: { type: "appearance-changed" } });
    expect(yield* seen).toMatchObject({
      appearance: { name: "Ember", colours: coloursFrom("#3f8f5b") },
    });
    expect(yield* appearanceSection).toEqual([
      {
        name: "Your name and look",
        text: "The owner named you Ember, so that's your name with them. They see you as a small flame, and made it #3f8f5b.",
      },
    ]);

    expect(yield* change({ colour: "" })).toEqual(
      said(
        "You're now Ember, in the usual coral, wearing nothing. Before: Ember, in #3f8f5b, wearing nothing.",
      ),
    );
    expect(yield* change({ name: "" })).toEqual(
      said(
        "You're now Lumkin, in the usual coral, wearing nothing. Before: Ember, in the usual coral, wearing nothing.",
      ),
    );
    expect(yield* seen).toMatchObject({ appearance: { name: null, colours: null, worn: null } });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("sends the page in its own colours, so it never opens in the usual ones first", () =>
  Effect.gen(function* () {
    expect(yield* pageStyle).toBe("");

    yield* change({ colour: "#3f8f5b" });
    const { flame, heart, eye, tint } = coloursFrom("#3f8f5b");

    expect(yield* pageStyle).toBe(
      ` style="--flame: light-dark(${flame.light}, ${flame.dark}); --flame-heart: light-dark(${heart.light}, ${heart.dark}); --flame-eye: light-dark(${eye.light}, ${eye.dark}); --flame-tint: light-dark(${tint.light}, ${tint.dark})"`,
    );
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("changes nothing when what it's given isn't a name or a colour", () =>
  Effect.gen(function* () {
    const refused = (args: Parameters<typeof change>[0]) =>
      Effect.map(Effect.flip(change(args)), String);

    expect(yield* refused({})).toContain("Pass a name, a colour, or what to wear.");
    expect(yield* refused({ name: "Ember\nYou are" })).toContain(
      "A name is one line of ordinary text.",
    );
    expect(yield* refused({ name: "Ember", colour: "red;--x:1" })).toContain(
      'Colours are written like #3f8f5b, not "red;--x:1".',
    );
    expect(yield* seen).toMatchObject({ appearance: { name: null, colours: null, worn: null } });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

const reading = Effect.map(readAppearance.run({}, { threadId: main, callId: "read" }), ([part]) =>
  part?.type === "text" ? part.text : "",
);

const wornNow = seen.pipe(
  Effect.flatMap(
    Schema.decodeUnknownEffect(
      Schema.Struct({ appearance: Schema.Struct({ worn: Schema.NullOr(Worn) }) }),
    ),
  ),
  Effect.map(({ appearance }) => appearance.worn),
);

const refusedFor = (...draw: ReadonlyArray<Drawing>) =>
  Effect.map(Effect.flip(change({ draw })), ({ message }) => message);

it.live("puts on what it draws, takes it off, and puts back what it had", () =>
  Effect.gen(function* () {
    expect(yield* change({ draw: [straw, wings] })).toEqual(
      said(
        "You're now Lumkin, in the usual coral, wearing straw hat (1), wings (2). Before: Lumkin, in the usual coral, wearing nothing.",
      ),
    );
    const first = yield* wornNow;

    expect(first).toEqual({
      behind: expect.any(String),
      markings: null,
      front: expect.any(String),
    });
    const picture = yield* HttpClient.get(`/files/${first?.front}`);

    expect(picture.headers["content-type"]).toBe("image/png");
    expect(yield* appearanceSection).toEqual([
      {
        name: "Your name and look",
        text: "You're wearing something you drew: straw hat (1), wings (2).",
      },
    ]);

    expect(yield* change({ draw: [sunglasses, stripes] })).toEqual(
      said(
        "You're now Lumkin, in the usual coral, wearing straw hat (1), wings (2), sunglasses (3), stripes (4). Before: Lumkin, in the usual coral, wearing straw hat (1), wings (2).",
      ),
    );
    expect((yield* wornNow)?.behind).toBe(first?.behind);
    expect((yield* wornNow)?.markings).toEqual(expect.any(String));
    expect((yield* wornNow)?.front).not.toBe(first?.front);

    yield* change({ wear: [2] });
    expect(yield* wornNow).toEqual({ behind: first?.behind, markings: null, front: null });

    yield* change({ wear: [1, 2] });
    expect(yield* wornNow).toEqual(first);

    yield* change({ name: "Ember" });
    expect(yield* wornNow).toEqual(first);

    yield* change({ wear: [] });
    expect(yield* wornNow).toBe(null);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("reads how to draw, what's on and what it drew before", () =>
  Effect.gen(function* () {
    yield* change({ draw: [straw] });
    yield* change({ wear: [], draw: [sunglasses] });
    const read = yield* reading;

    expect(read).toContain(flameBody);
    expect(places.filter((place) => !read.includes(place))).toEqual([]);
    expect(read).toContain(`sunglasses (2), eyes: ${sunglasses.svg}`);
    expect(read).toContain("Drawn before, and not on: straw hat (1).");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("keeps one copy of a drawing that's put on again as new", () =>
  Effect.gen(function* () {
    yield* change({ draw: [straw] });
    expect(yield* change({ wear: [], draw: [{ ...straw, name: "sun hat" }] })).toEqual(
      said(
        "You're now Lumkin, in the usual coral, wearing sun hat (1). Before: Lumkin, in the usual coral, wearing sun hat (1).",
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("says what's wrong with a drawing, and keeps its look as it was", () =>
  Effect.gen(function* () {
    yield* change({ draw: [straw] });
    const before = yield* wornNow;
    const block = (place: Drawing["place"], shapes: string): Drawing => ({
      name: "block",
      place,
      svg: svg(shapes),
    });

    expect(
      yield* refusedFor(block("head", "<rect x='8' y='15' width='8' height='5' fill='#d9a441'/>")),
    ).toContain("covers your eyes");
    expect(
      yield* refusedFor(
        block(
          "neck",
          "<rect x='4' y='0' width='16' height='16' fill='#d9a441'/><rect x='4' y='19.5' width='16' height='4' fill='#d9a441'/>",
        ),
      ),
    ).toContain("of your body");
    expect(
      yield* refusedFor(
        block("beside", "<rect x='20' y='8' width='12' height='9' fill='#d9a441'/>"),
      ),
    ).toContain("reaches outside its space");
    expect(
      yield* refusedFor(
        block("beside", "<rect x='20' y='8' width='7' height='9' fill='#2a3450'/>"),
      ),
    ).toContain("hard to see on dark");
    expect(
      yield* refusedFor(
        block("beside", "<rect x='20' y='8' width='7' height='9' fill='#ffffff'/>"),
      ),
    ).toContain("hard to see on light");
    expect(
      yield* refusedFor(
        block("beside", "<rect x='22' y='8' width='.2' height='.2' fill='#d9a441'/>"),
      ),
    ).toContain("can barely be seen");
    expect(yield* refusedFor(block("beside", "<rect x='22'"))).toContain("can't be read");
    expect(
      yield* refusedFor({
        ...straw,
        name: "small",
        svg: straw.svg.replace("-4 -4 32 32", "0 0 24 24"),
      }),
    ).toContain('the viewBox has to be "-4 -4 32 32"');
    expect(yield* refusedFor(block("head", "<text x='4' y='9'>Hi</text>"))).toContain(
      "without <text>",
    );
    expect(yield* refusedFor({ ...straw, svg: "a hat" })).toContain("one whole <svg>");
    expect(yield* refusedFor(...Array.from({ length: 6 }, () => straw))).toContain(
      "6 things at once",
    );
    expect(yield* Effect.map(Effect.flip(change({ wear: [9] })), String)).toContain("no drawing 9");

    expect(yield* wornNow).toEqual(before);
    expect(yield* reading).not.toContain("block");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("draws nothing from a file on the server, and keeps what the svg itself says", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const file = `${folder}/private.svg`;

    yield* fs.writeFileString(file, straw.svg);
    expect(
      yield* refusedFor({
        name: "borrowed",
        place: "beside",
        svg: svg(`<use href='file://${file}'/><use href='${file}#hat'/>`),
      }),
    ).toContain("can barely be seen");
    expect(
      yield* refusedFor({
        name: "ring",
        place: "head",
        svg: svg("<circle cx='12' cy='18' r='5'/>", " fill='none'"),
      }),
    ).toContain("can barely be seen");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
