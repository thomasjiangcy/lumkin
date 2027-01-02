import { Data, Effect, Stream } from "effect";

export type Push = { readonly branch: string; readonly commit: string };

export class NotThatPush extends Data.TaggedError("NotThatPush")<{ readonly message: string }> {}

const none = "0".repeat(40);
const longestStart = 65_536;
const wrong = (message: string) => Effect.fail(new NotThatPush({ message }));

type Start = "more" | "nothing" | "allowed" | { readonly problem: string };

const startOf = (body: Buffer, { branch, commit }: Push): Start => {
  const asked: Array<string> = [];
  let at = 0;

  while (body.length >= at + 4) {
    const size = body.toString("latin1", at, at + 4);

    if (!/^[0-9a-f]{4}$/i.test(size)) {
      return { problem: "This isn't a push Lumkin understands." };
    }
    const length = Number.parseInt(size, 16);

    if (length === 0) {
      if (asked.length === 0) {
        return body.length === at + 4 ? "nothing" : { problem: "This push says nothing." };
      }
      const [first = ""] = asked;
      const [, to, name] = /^[0-9a-f]{40} ([0-9a-f]{40}) ([^\0\n]+)/.exec(first) ?? [];

      return asked.length === 1 && to === commit && to !== none && name === `refs/heads/${branch}`
        ? "allowed"
        : { problem: "Only the commit that was handed over can be pushed, to its own branch." };
    }
    if (length < 5) {
      return { problem: "This isn't a push Lumkin understands." };
    }
    if (body.length < at + length) {
      break;
    }
    const line = body.toString("utf8", at + 4, at + length);

    if (!/^shallow [0-9a-f]{40}\n?$/.test(line)) {
      asked.push(line);
    }
    at += length;
  }
  return body.length > longestStart ? { problem: "This push is too long to check." } : "more";
};

export const onlyPush =
  (push: Push) =>
  <E, R>(body: Stream.Stream<Uint8Array, E, R>): Stream.Stream<Uint8Array, E | NotThatPush, R> =>
    Stream.suspend(() => {
      let held = Buffer.alloc(0);
      let allowed = false;

      return body.pipe(
        Stream.mapEffect((chunk) => {
          if (allowed) {
            return Effect.succeed(chunk);
          }
          held = Buffer.concat([held, chunk]);
          const start = startOf(held, push);

          if (typeof start === "object") {
            return wrong(start.problem);
          }
          if (start !== "allowed") {
            return Effect.succeed(new Uint8Array());
          }
          allowed = true;
          return Effect.succeed(new Uint8Array(held));
        }),
        Stream.filter((chunk) => chunk.length > 0),
        Stream.concat(
          Stream.suspend(() =>
            allowed || held.length === 0
              ? Stream.empty
              : startOf(held, push) === "nothing"
                ? Stream.make(new Uint8Array(held))
                : Stream.fromEffect(wrong("This push stopped before it said what it changes.")),
          ),
        ),
      );
    });
