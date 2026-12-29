import { Effect, Schema, Stream } from "effect";

import { BrowserPages, OpenIn } from "#browser/pages.ts";
import type { Seen } from "#browser/program.ts";
import { Step } from "#browser/steps.ts";
import { ownersPlace } from "#browser/where.ts";
import { upload } from "#files/uploads.ts";
import { Member } from "#member/member.ts";
import { pageAt } from "./page.ts";
import { makeTool, text, type ToolContext, ToolFailed } from "./tool.ts";

const mostSteps = 10;

const inThisThread = ({ threadId }: ToolContext) =>
  Effect.map(Member, ({ id }) => new OpenIn({ threadId, memberId: id }));

const shown = Effect.fnUntraced(function* ({ address, title, contents, picture, notDone }: Seen) {
  const file =
    picture === undefined ? undefined : yield* upload(Stream.make(picture), "image/jpeg");

  return {
    content: [
      ...text(
        [
          ...(notDone === undefined ? [] : [notDone]),
          title === "" ? address : `${title}\n${address}`,
          contents,
        ].join("\n\n"),
      ),
      ...(file === undefined ? [] : [{ type: "file" as const, ...file, name: "page.jpg" }]),
    ],
    pages: [pageAt(address, title)],
  };
});

export const openPage = makeTool({
  name: "browser__open",
  description:
    "Opens a public web page in a real browser. Returns what's on it, with a ref like e12 for each thing you can use, and a picture of the part on screen. web__fetch is quicker for reading, so use this when that leaves out what you need, or when you have to tap, fill in or see something. You're not signed in anywhere. The page stays open for a few minutes, for browser__act.",
  parameters: Schema.Struct({
    url: Schema.String.annotate({ description: "An http or https URL." }),
  }),
  replay: "safe",
  readOnly: true,
  run: ({ url }, context) =>
    Effect.gen(function* () {
      const parsed = URL.parse(url);
      if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
        return yield* new ToolFailed({ message: `${url} isn't an http or https URL.` });
      }
      const { open } = yield* BrowserPages;
      const seen = yield* open(yield* inThisThread(context), {
        address: parsed.href,
        ...(yield* ownersPlace),
      });

      return yield* shown(seen);
    }).pipe(
      Effect.catchTag("CantBrowse", ({ why }) => new ToolFailed({ message: why })),
      Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die),
    ),
});

export const actOnPage = makeTool({
  name: "browser__act",
  description:
    "Takes steps on the page you have open, in order, and returns the page as it is afterwards. Refs change, so use the ones you got last. Before a step that buys, books, sends, posts or signs up for something, ask them, unless they've already asked for exactly that. Never fill in a password or a card number.",
  parameters: Schema.Struct({
    steps: Schema.Array(Step).check(Schema.isMinLength(1), Schema.isMaxLength(mostSteps)),
  }),
  replay: "unsafe",
  run: ({ steps }, context) =>
    Effect.gen(function* () {
      const { act } = yield* BrowserPages;

      return yield* shown(yield* act(yield* inThisThread(context), steps));
    }).pipe(
      Effect.catchTag("CantBrowse", ({ why }) => new ToolFailed({ message: why })),
      Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die),
    ),
});
