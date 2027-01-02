import { randomBytes } from "node:crypto";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request as ask,
  type Server,
} from "node:http";
import type { Duplex } from "node:stream";

import { Effect } from "effect";

const shownPort = 4101;
const outsidePort = 8443;

const isOurs = (cookie: string) => /^\s*(__Host-|__Secure-)?lumkin/i.test(cookie);

export const withoutOurCookies = (headers: IncomingHttpHeaders): IncomingHttpHeaders => {
  const { cookie, ...others } = headers;
  const kept = (cookie ?? "").split(";").filter((each) => each.trim() !== "" && !isOurs(each));

  return kept.length === 0 ? others : { ...others, cookie: kept.join(";").trim() };
};

const answered = (headers: IncomingHttpHeaders): IncomingHttpHeaders => {
  const { "set-cookie": set, ...others } = headers;
  const kept = (set ?? []).filter((each) => !isOurs(each));

  return kept.length === 0 ? others : { ...others, "set-cookie": kept };
};

const keyCookie = "lumkin_site";
const entrance = "/__lumkin/";

const keyIn = ({ headers }: IncomingMessage) =>
  new RegExp(`(?:^|;\\s*)${keyCookie}=([\\w-]+)`).exec(headers.cookie ?? "")?.[1] ?? "";

export type Entry = { readonly key: string; readonly path: string };

export const entryTo = ({ key, path }: Entry) => `${entrance}${key}?to=${encodeURIComponent(path)}`;

const entering = (request: IncomingMessage) => {
  const url = new URL(request.url ?? "/", "http://site");

  return url.pathname.startsWith(entrance)
    ? { key: url.pathname.slice(entrance.length), to: url.searchParams.get("to") ?? "/" }
    : null;
};

const staysHere = (path: string) => new URL(path, "http://site").origin === "http://site";

export const passingOn = (siteFor: (key: string) => string | null): Server => {
  const pass = (request: IncomingMessage) => {
    const origin = siteFor(keyIn(request));

    if (origin === null) {
      return null;
    }
    const { host } = new URL(origin);

    return ask(new URL(request.url ?? "/", origin), {
      method: request.method,
      headers: {
        ...withoutOurCookies(request.headers),
        host,
        ...(request.headers.origin === undefined ? {} : { origin }),
      },
    });
  };
  const server = createServer((request, response) => {
    const entry = entering(request);

    if (entry !== null) {
      if (siteFor(entry.key) === null || !staysHere(entry.to)) {
        response.writeHead(404).end();
        return;
      }
      response
        .writeHead(302, {
          location: entry.to,
          "referrer-policy": "no-referrer",
          "set-cookie": `${keyCookie}=${entry.key}; Path=/; HttpOnly; Secure; SameSite=Lax`,
        })
        .end();
      return;
    }
    const passed = pass(request);

    if (passed === null) {
      response.writeHead(404).end();
      return;
    }
    passed.on("response", (reply) => {
      response.writeHead(reply.statusCode ?? 502, answered(reply.headers));
      reply.pipe(response);
    });
    passed.on("error", () => {
      if (!response.headersSent) {
        response.writeHead(502);
      }
      response.end();
    });
    request.pipe(passed);
  });

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const passed = pass(request);

    socket.on("error", () => passed?.destroy());
    if (passed === null) {
      socket.destroy();
      return;
    }
    passed.on("error", () => socket.destroy());
    passed.on("response", () => socket.destroy());
    passed.on("upgrade", (reply, other, first) => {
      const lines = Object.entries(answered(reply.headers)).flatMap(([name, value]) =>
        [value ?? []].flat().map((each) => `${name}: ${each}`),
      );

      socket.write(["HTTP/1.1 101 Switching Protocols", ...lines, "", ""].join("\r\n"));
      socket.write(first);
      other.write(head);
      other.on("error", () => socket.destroy());
      socket.on("close", () => other.destroy());
      other.pipe(socket).pipe(other);
    });
    passed.end();
  });

  return server;
};

export const isFarAway = (url: URL) => url.hostname !== "localhost";

export const outsideOrigin = (url: URL) => `https://${url.hostname}:${outsidePort}`;

export const showing = (url: URL) =>
  Effect.gen(function* () {
    const sites = new Map<string, string>();

    if (!isFarAway(url)) {
      return (origin: string, path: string) => origin + path;
    }
    const server = yield* Effect.acquireRelease(
      Effect.sync(() => passingOn((key) => sites.get(key) ?? null)),
      (server) =>
        Effect.sync(() => {
          server.close();
          server.closeAllConnections();
        }),
    );

    server.on("error", () => undefined);
    server.listen(shownPort, "127.0.0.1");
    return (origin: string, path: string) => {
      const known = [...sites].find(([, site]) => site === origin)?.[0];
      const key = known ?? randomBytes(24).toString("base64url");

      sites.set(key, origin);
      return outsideOrigin(url) + entryTo({ key, path });
    };
  });
