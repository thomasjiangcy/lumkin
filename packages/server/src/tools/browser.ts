import { Effect, Option, Schema, Stream } from "effect";

import type { HeldBack } from "#browser/limits.ts";
import { BrowserPages, OpenIn, type SeenIn } from "#browser/pages.ts";
import type { BrowserProvider } from "#browser/providers.ts";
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

const heldBack = ({ why, site, triedAnyway }: HeldBack) =>
  [
    why === "refused"
      ? `${site} refused this browser in the last day, so it's being left alone.`
      : `${site} has been opened too often from this browser in the last day.`,
    triedAnyway
      ? "It was already tried anyway for their last message, so don't try again unless they ask again."
      : "Find it another way, or tell them. Only if they ask you to try anyway, open it with try_anyway.",
  ].join(" ");

const refusedNote =
  "The site refused this visit or wants proof that a person is there. Don't try to get past that.";

const tryAnyway = {
  try_anyway: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Opens a site that's being left alone. Only when their last message asks you to try it anyway. It works once for each message.",
    }),
  ),
};

const shown = Effect.fnUntraced(function* (seen: SeenIn) {
  const { page, browser, address, title, contents, picture, refused, notDone } = seen;
  const file =
    picture === undefined ? undefined : yield* upload(Stream.make(picture), "image/jpeg");
  const others = seen.open.filter(({ id }) => id !== page);

  return {
    content: [
      ...text(
        [
          ...(refused ? [refusedNote] : []),
          ...(notDone === undefined ? [] : [notDone]),
          [`Page ${page} in ${browser}`, ...(title === "" ? [] : [title]), address].join("\n"),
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
  { url, browser, try_anyway = false }: { url: string; browser?: string; try_anyway?: boolean },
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
      browser,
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

type Offered = Pick<BrowserProvider, "name" | "about" | "limitedAs">;

export const openPage = (browsers: readonly [Offered, ...ReadonlyArray<Offered>]) => {
  const tool = {
    name: "browser__open",
    description:
      "Opens a public web page in a real browser. Returns the page's id, what's on it, with a ref like e12 for each thing you can use, and a picture of the part on screen. web__fetch is quicker for reading, so use this when that leaves out what you need, or when you have to tap, fill in or see something. Pages stay open for a few minutes after you last used the browser, for browser__act, and you can have several open.",
    replay: "safe",
    readOnly: true,
    run: open,
  } as const;
  const parameters = {
    url: Schema.String.annotate({ description: "An http or https URL." }),
    browser: Schema.optionalKey(
      Schema.Literals(browsers.map(({ name }) => name)).annotate({
        description: [
          `The browser to open it in, ${browsers[0].name} if you leave it out.`,
          ...browsers.map(({ about }) => about),
        ].join(" "),
      }),
    ),
  };

  return browsers.some(({ limitedAs }) => limitedAs !== undefined)
    ? makeTool({ ...tool, parameters: Schema.Struct({ ...parameters, ...tryAnyway }) })
    : makeTool({ ...tool, parameters: Schema.Struct(parameters) });
};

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
