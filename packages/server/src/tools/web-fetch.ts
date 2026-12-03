import { gfm } from "@joplin/turndown-plugin-gfm";
import { createDocument } from "@mixmark-io/domino";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { Effect, Layer, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { globalHttpAgent, globalHttpsAgent } from "request-filtering-agent";
import TurndownService from "turndown";

import { makeTool, text, ToolFailed } from "./tool.ts";

const largest = 10_000_000;

/** Reaches only public addresses, so a page can't send Lumkin to its own server or the local network. */
const publicWeb = NodeHttpClient.layerNodeHttpNoAgent.pipe(
  Layer.provide(
    Layer.succeed(NodeHttpClient.HttpAgent, { http: globalHttpAgent, https: globalHttpsAgent }),
  ),
);

const absolute = (url: string, base: string) => URL.parse(url, base)?.href ?? url;

const toMarkdown = (html: string, base: string) => {
  // Removed from the page itself, since a table too complex for Markdown is kept as HTML.
  const page = createDocument(html);
  for (const node of page.querySelectorAll("script, style, template, svg")) {
    node.remove();
  }

  return new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
  })
    .use(gfm)
    .addRule("link", {
      filter: (node) => node.nodeName === "A" && node.getAttribute("href") !== null,
      replacement: (content, node) =>
        `[${content}](${absolute(node.getAttribute("href") ?? "", base).replace(/[()]/g, "\\$&")})`,
    })
    .addRule("image", {
      filter: "img",
      replacement: (_, node) => {
        const alt = node.getAttribute("alt") ?? "";
        const src = node.getAttribute("src") ?? "";

        return src === "" || src.startsWith("data:")
          ? alt
          : `![${alt}](${absolute(src, base).replace(/[()]/g, "\\$&")})`;
      },
    })
    .turndown(page)
    .trim();
};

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
      "Fetches a web page and returns it as Markdown, with its links made absolute. Text that isn't HTML comes back as it is. Only public addresses can be reached.",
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
        const page = html ? toMarkdown(body, response.request.url) : body;

        return text(page.trim() === "" ? "[The page has no text.]" : page);
      }).pipe(Effect.provide(web)),
  });

export const webFetch = makeWebFetch(publicWeb);
