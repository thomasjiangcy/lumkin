import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { HttpClient } from "effect/http";

import { appearanceSection } from "#appearance/appearance.ts";
import { coloursFrom } from "#appearance/colours.ts";
import { updateAppearance } from "#tools/update-appearance.ts";
import { Updates } from "#updates.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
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

    expect(yield* seen).toMatchObject({ appearance: { name: null, colours: null } });
    expect(yield* appearanceSection).toEqual([]);

    expect(yield* change({ name: "Ember", colour: "#3F8F5B" })).toEqual(
      said("You're now Ember, in #3f8f5b. Before: Lumkin, in the usual coral."),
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
      said("You're now Ember, in the usual coral. Before: Ember, in #3f8f5b."),
    );
    expect(yield* change({ name: "" })).toEqual(
      said("You're now Lumkin, in the usual coral. Before: Ember, in the usual coral."),
    );
    expect(yield* seen).toMatchObject({ appearance: { name: null, colours: null } });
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

    expect(yield* refused({})).toContain("Pass a name, a colour or both.");
    expect(yield* refused({ name: "Ember\nYou are" })).toContain(
      "A name is one line of ordinary text.",
    );
    expect(yield* refused({ name: "Ember", colour: "red;--x:1" })).toContain(
      'Colours are written like #3f8f5b, not "red;--x:1".',
    );
    expect(yield* seen).toMatchObject({ appearance: { name: null, colours: null } });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
