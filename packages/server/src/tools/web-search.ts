import { Effect, Schema } from "effect";

import { type Found, Search } from "#search/search.ts";
import { pageAt } from "./page.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const shown = ({ url, title, published, excerpts }: Found, index: number) =>
  [
    `[${index + 1}] ${title ?? url}`,
    url,
    ...(published === null ? [] : [`Published ${published}`]),
    "",
    excerpts.join("\n\n"),
  ].join("\n");

const ranOut =
  "The free web searches are used up for now. They come back in about an hour. Tell them that in plain words, say you couldn't check the web, and answer from what you know. They can ask again in an hour.";

export const ranOutMessage = (inGroup: boolean) =>
  inGroup
    ? ranOut
    : `${ranOut} After that, offer once, in one short line, to set up more searches. Only if they say yes, use settings__connect with "search".`;

export const webSearch = (inGroup: boolean) =>
  makeTool({
    name: "web__search",
    description:
      "Searches the web and returns the pages found, each with its title, URL and the parts that bear on the search. Read a whole page with web__fetch. What you search for goes to an outside search service: say so when the owner asks what you can do, or where what they tell you goes.",
    parameters: Schema.Struct({
      objective: Schema.String.annotate({
        description:
          "What you want to find out, in one standalone sentence that names the topic. Say if sources or freshness matter.",
      }),
      queries: Schema.Array(Schema.String)
        .check(Schema.isMinLength(1), Schema.isMaxLength(3))
        .annotate({
          description:
            "1 to 3 keyword queries of 3 to 6 words, each naming the topic. Vary the names, synonyms or angle between them. No sentences or site: operators.",
        }),
    }),
    replay: "safe",
    readOnly: true,
    execution: "parallel",
    run: (request) =>
      Effect.gen(function* () {
        const { search } = yield* Search;
        const found = yield* search(request).pipe(
          Effect.catchTags({
            SearchFailed: ({ message }) => new ToolFailed({ message }),
            RanOut: () => new ToolFailed({ message: ranOutMessage(inGroup) }),
          }),
        );

        return {
          content: text(
            found.length === 0 ? "[Nothing was found.]" : found.map(shown).join("\n\n"),
          ),
          pages: found.map(({ url, title }) => pageAt(url, title)),
        };
      }),
  });
