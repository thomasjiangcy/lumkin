import { expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";

import { onlyPush } from "./pushed.ts";

const before = "1".repeat(40);
const commit = "a".repeat(40);
const other = "b".repeat(40);
const branch = "lumkin/trips-1234";
const pack = "PACK....";

const line = (text: string) => (text.length + 4).toString(16).padStart(4, "0") + text;
const command = (to = commit, ref = `refs/heads/${branch}`) =>
  line(`${before} ${to} ${ref}\0 report-status side-band-64k agent=git/2.50`);

const sent = (body: string, size = body.length) =>
  Stream.fromIterable(
    Array.from(
      { length: Math.ceil(body.length / size) },
      (_, index) =>
        new Uint8Array(Buffer.from(body.slice(index * size, (index + 1) * size), "latin1")),
    ),
  ).pipe(
    onlyPush({ branch, commit }),
    Stream.runFold(
      () => "",
      (all, chunk) => all + Buffer.from(chunk).toString("latin1"),
    ),
    Effect.catchTag("NotThatPush", () => Effect.succeed("refused")),
  );

it.live("passes on the one push that was agreed, however it's cut up", () =>
  Effect.gen(function* () {
    const whole = `${command()}0000${pack}`;
    const shallow = `${line(`shallow ${before}`)}${whole}`;

    for (const size of [1, 7, whole.length]) {
      expect(yield* sent(whole, size)).toBe(whole);
      expect(yield* sent(shallow, size)).toBe(shallow);
    }
    expect(yield* sent("0000")).toBe("0000");
  }),
);

it.live("refuses every other push before any of it is sent", () =>
  Effect.gen(function* () {
    const refused = [
      `${command(other)}0000${pack}`,
      `${command(commit, "refs/heads/main")}0000${pack}`,
      `${command(commit, `refs/tags/${branch}`)}0000${pack}`,
      `${command("0".repeat(40))}0000`,
      `${command()}${line(`${before} ${other} refs/heads/main`)}0000${pack}`,
      `${line(`push-cert\0 agent`)}${command()}0000${pack}`,
      `0000${command()}0000${pack}`,
      `0001${command()}0000${pack}`,
      command(),
      "not a push",
    ];

    for (const body of refused) {
      expect(yield* sent(body)).toBe("refused");
      expect(yield* sent(body, 3)).toBe("refused");
    }
  }),
);
