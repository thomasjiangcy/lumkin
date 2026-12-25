import { createServer, type ServerResponse } from "node:http";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { makeWebFetch, webFetch } from "#tools/web-fetch.ts";

const page = `<!doctype html><html><head><title>Plans · Example Docs</title>
<meta property="og:site_name" content="Example Docs">
<style>.plan{color:red}</style><script>window.bundle = "code";</script></head><body>
<header><nav><a href="../index">All docs</a> <a href="../pricing">Pricing</a> <a href="../login">Sign in</a></nav></header>
<aside class="sidebar"><ul><li><a href="intro">Introduction</a></li><li><a href="setup">Setup</a></li></ul></aside>
<main><article>
<h1>Plans</h1>
<p>Every plan comes with the same tools, and you can change plans whenever you like. Paid plans add more room for files, and a longer history of what was said.</p>
<p>Read the <a href="next">next page</a> or <a href="https://example.com/x">elsewhere</a>.</p>
<img src="/chart.png" alt="Chart">
<table><thead><tr><th>Plan</th><th>Price</th></tr></thead>
<tbody><tr><td>Free</td><td>$0</td></tr><tr><td>Plus</td><td>$8</td></tr></tbody></table>
</article></main>
<footer><p>© 2026 Example</p><a href="/privacy">Privacy</a></footer>
</body></html>`;

const routes: Record<string, (response: ServerResponse) => void> = {
  "/old": (response) => response.writeHead(302, { location: "/docs/plans" }).end(),
  "/docs/plans": (response) =>
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page),
  "/notes.txt": (response) =>
    response.writeHead(200, { "content-type": "text/plain" }).end("Just text.\n"),
  "/photo.png": (response) =>
    response.writeHead(200, { "content-type": "image/png" }).end(Buffer.from([0x89, 0x50])),
};

const startServer = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<ReturnType<typeof createServer>>((listening) => {
        const server = createServer((request, response) =>
          (routes[request.url ?? ""] ?? ((missing) => missing.writeHead(404).end()))(response),
        );
        server.listen(0, "127.0.0.1", () => listening(server));
      }),
  ),
  (server) =>
    Effect.sync(() => {
      server.closeAllConnections();
      server.close();
    }),
).pipe(
  Effect.map((server) => {
    const address = server.address();
    return typeof address === "object" && address !== null ? address.port : 0;
  }),
);

const context = { threadId: "thread", callId: "call_0" };

const reachingAnything = makeWebFetch(NodeHttpClient.layerNodeHttp);

const fetched = (url: string) =>
  reachingAnything
    .run({ url }, context)
    .pipe(
      Effect.map(({ content }) =>
        content.map((part) => ("text" in part ? part.text : "")).join(""),
      ),
    );

const failure = (url: string, tool = reachingAnything) =>
  Effect.map(Effect.flip(tool.run({ url }, context)), ({ message }) => message);

it.live(
  "turns a page's main content into Markdown, following redirects and making links absolute",
  () =>
    Effect.gen(function* () {
      const port = yield* startServer;
      const base = `http://127.0.0.1:${port}`;

      expect(yield* fetched(`${base}/old`)).toBe(
        [
          "# Plans",
          "",
          "Example Docs",
          "",
          "Every plan comes with the same tools, and you can change plans whenever you like. Paid plans add more room for files, and a longer history of what was said.",
          "",
          `Read the [next page](${base}/docs/next) or [elsewhere](https://example.com/x).`,
          "",
          `![Chart](${base}/chart.png)`,
          "",
          "| Plan | Price |",
          "| --- | --- |",
          "| Free | $0 |",
          "| Plus | $8 |",
        ].join("\n"),
      );
      expect(yield* fetched(`${base}/notes.txt`)).toBe("Just text.\n");
      expect(yield* failure(`${base}/photo.png`)).toBe(`${base}/photo.png is image/png, not text.`);
      expect(yield* failure(`${base}/gone`)).toBe(`${base}/gone answered with status 404.`);
      expect(yield* failure("file:///etc/passwd")).toBe(
        "file:///etc/passwd isn't an http or https URL.",
      );
    }).pipe(Effect.scoped),
);

it.live("tells which page it read, where it ended up and its title", () =>
  Effect.gen(function* () {
    const base = `http://127.0.0.1:${yield* startServer}`;
    const pages = (url: string) =>
      Effect.map(reachingAnything.run({ url }, context), (given) => given.pages);

    expect(yield* pages(`${base}/old`)).toEqual([{ url: `${base}/docs/plans`, title: "Plans" }]);
    expect(yield* pages(`${base}/notes.txt`)).toEqual([{ url: `${base}/notes.txt` }]);
  }).pipe(Effect.scoped),
);

it.live("won't reach this machine or the local network", () =>
  Effect.gen(function* () {
    const port = yield* startServer;

    for (const host of ["127.0.0.1", "localhost", "[::1]", "10.0.0.1", "169.254.169.254"]) {
      expect(yield* failure(`http://${host}:${port}/docs/plans`, webFetch)).toMatch(
        /is not allowed/,
      );
    }
  }).pipe(Effect.scoped),
);
