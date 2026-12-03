import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { Effect, Layer, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { Defuddle } from "defuddle/node";
import { parseHTML } from "linkedom";
import { globalHttpAgent, globalHttpsAgent } from "request-filtering-agent";

import { makeTool, text, ToolFailed } from "./tool.ts";

const largest = 10_000_000;

/** Reaches only public addresses, so a page can't send Lumkin to its own server or the local network. */
const publicWeb = NodeHttpClient.layerNodeHttpNoAgent.pipe(
  Layer.provide(
    Layer.succeed(NodeHttpClient.HttpAgent, { http: globalHttpAgent, https: globalHttpsAgent }),
  ),
);

/** The page's main content, under its title and where it's from, without menus, sidebars or footers. */
const read = (html: string, url: string) =>
  Effect.tryPromise({
    // Defuddle can fetch transcripts and comments itself, which would get past the guard above.
    try: () => Defuddle(parseHTML(html).document, url, { markdown: true, useAsync: false }),
    catch: (error) =>
      new ToolFailed({
        message: `Couldn't read ${url}: ${error instanceof Error ? error.message : String(error)}`,
      }),
  }).pipe(
    Effect.map(({ title, site, author, published, content }) => {
      const from = [...new Set([site, author, published])].filter((part) => part !== "");

      return [title === "" ? "" : `# ${title}`, from.join(" · "), content.trim()]
        .filter((part) => part !== "")
        .join("\n\n");
    }),
  );

const decode = (bytes: Uint8Array, charset: string | undefined) => {
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
};

/** `web` is how it reaches the web, which tests set to reach their own server. */
export const makeWebFetch = (web: Layer.Layer<HttpClient.HttpClient>) =>
  makeTool({
    name: "web_fetch",
    description:
      "Fetches a web page and returns its main content as Markdown, under its title, without menus, sidebars or footers. Text that isn't HTML comes back as it is. Only public addresses can be reached.",
    parameters: Schema.Struct({
      url: Schema.String.annotate({ description: "An http or https URL." }),
    }),
    replay: "safe",
    execution: "parallel",
    run: ({ url }) =>
      Effect.gen(function* () {
        const parsed = URL.parse(url);
        if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
          return yield* new ToolFailed({ message: `${url} isn't an http or https URL.` });
        }

        const client = HttpClient.followRedirects(yield* HttpClient.HttpClient, 10);
        const response = yield* client
          .execute(
            HttpClientRequest.get(parsed).pipe(
              HttpClientRequest.setHeaders({
                accept: "text/markdown, text/html;q=0.9, */*;q=0.8",
                "user-agent": "Lumkin",
              }),
            ),
          )
          .pipe(
            Effect.mapError(
              (error) =>
                new ToolFailed({
                  message: `Couldn't fetch ${url}: ${error.cause instanceof Error ? error.cause.message : error.message}`,
                }),
            ),
          );

        if (response.status < 200 || response.status >= 300) {
          return yield* new ToolFailed({
            message: `${url} answered with status ${response.status}.`,
          });
        }

        const [type = "", ...parameters] = (response.headers["content-type"] ?? "")
          .toLowerCase()
          .split(";")
          .map((part) => part.trim());
        const html = type === "text/html" || type === "application/xhtml+xml";
        if (
          type !== "" &&
          !type.startsWith("text/") &&
          !type.includes("json") &&
          !type.includes("xml") &&
          !type.includes("javascript")
        ) {
          return yield* new ToolFailed({ message: `${url} is ${type}, not text.` });
        }

        const chunks: Array<Uint8Array> = [];
        let size = 0;
        yield* response.stream.pipe(
          Stream.mapError(
            (error) => new ToolFailed({ message: `Couldn't fetch ${url}: ${error.message}` }),
          ),
          Stream.runForEach((chunk) => {
            size += chunk.length;
            chunks.push(chunk);
            return size > largest
              ? Effect.fail(new ToolFailed({ message: `${url} is larger than 10 MB.` }))
              : Effect.void;
          }),
        );

        const charset = parameters.find((part) => part.startsWith("charset="))?.slice(8);
        const body = decode(Buffer.concat(chunks), charset);
        const page = html ? yield* read(body, response.request.url) : body;

        return text(page.trim() === "" ? "[The page has no text.]" : page);
      }).pipe(Effect.provide(web)),
  });

export const webFetch = makeWebFetch(publicWeb);
