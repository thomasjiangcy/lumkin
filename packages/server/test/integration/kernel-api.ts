import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";

import { Effect } from "effect";
import { type Browser, chromium } from "playwright-core";

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createNetServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;

      server.close(() => resolve(port));
    });
  });

export const goodKey = "sk_whole_account";
export const projectKey = "sk_one_project";

export const startKernel = Effect.acquireRelease(
  Effect.promise(async () => {
    const open = new Map<string, Browser>();
    const made: Array<unknown> = [];
    const account = { left: "5.00" };

    const openBrowser = async () => {
      const port = await freePort();
      const browser = await chromium.launch({
        args: [`--remote-debugging-port=${port}`, "--user-agent=Kernel"],
      });
      const version = await fetch(`http://127.0.0.1:${port}/json/version`);
      const { webSocketDebuggerUrl }: { webSocketDebuggerUrl: string } = JSON.parse(
        await version.text(),
      );
      const id = `browser-${made.length}`;

      open.set(id, browser);

      return { session_id: id, cdp_ws_url: webSocketDebuggerUrl };
    };
    const answer = async (method: string, path: string, key: string, body: string) => {
      if (key !== goodKey && key !== projectKey) {
        return [401, { code: "unauthorized", message: "No" }] as const;
      }
      if (method === "GET" && path === "/org/usage") {
        return key === projectKey
          ? ([403, { code: "forbidden", message: "No" }] as const)
          : ([200, { credits: { remaining_usd: account.left } }] as const);
      }
      if (method === "POST" && path === "/browsers") {
        made.push(JSON.parse(body));

        return [200, await openBrowser()] as const;
      }
      const id = path.replace("/browsers/", "");
      const browser = open.get(id);

      if (method === "DELETE" && browser !== undefined) {
        open.delete(id);
        await browser.close();

        return [204, undefined] as const;
      }

      return [404, { code: "not_found", message: "No" }] as const;
    };
    const server = createServer((request, response) => {
      let body = "";

      request.on("data", (part: Buffer) => (body += part.toString()));
      request.on("end", () => {
        const key = (request.headers.authorization ?? "").replace("Bearer ", "");

        void answer(request.method ?? "", request.url ?? "", key, body).then(([status, said]) =>
          response
            .writeHead(status, { "content-type": "application/json" })
            .end(said === undefined ? undefined : JSON.stringify(said)),
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    return { server, open, made, account, url: `http://127.0.0.1:${port}` };
  }),
  ({ server, open }) =>
    Effect.promise(async () => {
      server.closeAllConnections();
      server.close();
      await Promise.all([...open.values()].map((browser) => browser.close()));
    }),
);
