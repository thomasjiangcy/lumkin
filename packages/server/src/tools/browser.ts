import { Effect, Option, Schema, Stream } from "effect";

import type { HeldBack } from "#browser/limits.ts";
import { BrowserPages, OpenIn, type SeenIn } from "#browser/pages.ts";
import { Step } from "#browser/steps.ts";
import { ownersPlace } from "#browser/where.ts";
import { upload } from "#files/uploads.ts";
import { Member } from "#member/member.ts";
import { messageAnswered } from "#thread/asked.ts";
import { pageAt } from "./page.ts";
import { makeTool, text, type ToolContext, ToolFailed } from "./tool.ts";

const mostSteps = 10;

const inThisThread = ({ threadId }: ToolContext) =>
  Effect.map(Member, ({ id }) => new OpenIn({ threadId, memberId: id }));

const onKernel = (why: string | undefined) =>
  why === undefined ? [] : [`It couldn't be opened on Kernel instead: ${why}`];

const heldBack = ({ why, site, place, triedAnyway, notElsewhere }: HeldBack) => {
  const from = place === "kernel" ? "Kernel" : "their machines";

  return [
    why === "refused"
      ? `${site} refused a visit from ${from} in the last day, so it's being left alone.`
      : `${site} has been opened too often from ${from} in the last day.`,
    ...onKernel(notElsewhere),
    triedAnyway
      ? "It was already tried anyway for their last message, so don't try again unless they ask again."
      : "Find it another way, or tell them. Only if they ask you to try anyway, open it with try_anyway.",
  ].join(" ");
};

const refusedNote =
  "The site refused this visit or wants proof that a person is there. Don't try to get past that.";

const missingNotes = {
  stylesheet: "Some of this page's styling didn't load, so the picture may look wrong.",
  script: "Some of this page's scripts didn't load, so parts of it may be missing or not work.",
};

const shown = Effect.fnUntraced(function* (seen: SeenIn) {
  const { page, on, address, title, contents, picture, refused, missing, notDone, notElsewhere } =
    seen;
  const file =
    picture === undefined ? undefined : yield* upload(Stream.make(picture), "image/jpeg");
  const others = seen.open.filter(({ id }) => id !== page);

  return {
    content: [
      ...text(
        [
          ...(refused ? [refusedNote, ...onKernel(notElsewhere)] : []),
          ...new Set(missing.map(({ kind }) => missingNotes[kind])),
          ...(notDone === undefined ? [] : [notDone]),
          [`Page ${page} ${on}`, ...(title === "" ? [] : [title]), address].join("\n"),
          ...(others.length === 0
            ? []
            : [
                [
                  "Also open:",
                  ...others.map(({ id, title, address }) => [id, title, address].join(" ")),
                ].join("\n"),
              ]),
          contents,
        ].join("\n\n"),
      ),
      ...(file === undefined ? [] : [{ type: "file" as const, ...file, name: "page.jpg" }]),
    ],
    pages: [pageAt(address, title)],
  };
});

const open = (
  { url, try_anyway = false }: { url: string; try_anyway?: boolean },
  context: ToolContext,
) =>
  Effect.gen(function* () {
    const parsed = URL.parse(url);
    if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
      return yield* new ToolFailed({ message: `${url} isn't an http or https URL.` });
    }
    const message = try_anyway ? yield* messageAnswered(context.threadId) : Option.none();
    if (try_anyway && Option.isNone(message)) {
      return yield* new ToolFailed({
        message: "try_anyway only works while you're answering a message where they ask for it.",
      });
    }
    const pages = yield* BrowserPages;
    const seen = yield* pages.open(
      yield* inThisThread(context),
      { address: parsed.href, ...(yield* ownersPlace) },
      Option.getOrUndefined(message),
    );

    return yield* shown(seen);
  }).pipe(
    Effect.catchTags({
      CantBrowse: ({ why }) => new ToolFailed({ message: why }),
      HeldBack: (held) => new ToolFailed({ message: heldBack(held) }),
    }),
    Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die),
  );

export const openPage = makeTool({
  name: "browser__open",
  description:
    "Opens a public web page in a real browser, on one of the owner's machines if one is free and on Lumkin's server otherwise. If the site refuses and they've connected Kernel, it's opened there instead. It isn't signed in anywhere. Returns the page's id, what's on it, with a ref like e12 for each thing you can use, and a picture of the part on screen. web__fetch is quicker for reading, so use this when that leaves out what you need, or when you have to tap, fill in or see something. Pages stay open for a few minutes after you last used the browser, for browser__act, and you can have several open.",
  parameters: Schema.Struct({
    url: Schema.String.annotate({ description: "An http or https URL." }),
    try_anyway: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "Opens a site that's being left alone. Only when their last message asks you to try it anyway. It works once for each message.",
      }),
    ),
  }),
  replay: "safe",
  readOnly: true,
  run: open,
});

export const actOnPage = makeTool({
  name: "browser__act",
  description:
    "Takes steps on a page you have open, in order, and returns the page as it is afterwards. If the steps open a new page, it returns that one, with its own id. Refs change, so use the ones you got last. Before a step that buys, books, sends, posts or signs up for something, ask them, unless they've already asked for exactly that. Never fill in a password or a card number.",
  parameters: Schema.Struct({
    page: Schema.String.annotate({ description: "The page's id." }),
    steps: Schema.Array(Step)
      .check(Schema.isMaxLength(mostSteps))
      .annotate({ description: "Leave this empty to look at the page again." }),
  }),
  replay: "unsafe",
  run: ({ page, steps }, context) =>
    Effect.gen(function* () {
      const { act } = yield* BrowserPages;

      return yield* shown(yield* act(yield* inThisThread(context), page, steps));
    }).pipe(
      Effect.catchTags({
        CantBrowse: ({ why }) => new ToolFailed({ message: why }),
        HeldBack: (held) => new ToolFailed({ message: heldBack(held) }),
      }),
      Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die),
    ),
});
