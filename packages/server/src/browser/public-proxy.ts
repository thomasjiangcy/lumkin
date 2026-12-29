import { Agent, createServer, type IncomingMessage, request } from "node:http";
import { isIP } from "node:net";
import type { Duplex } from "node:stream";
import { pipeline } from "node:stream";

import { globalHttpAgent } from "request-filtering-agent";

const direct = new Agent();
const notPublic = "Only public addresses can be reached.";

const hostOf = ({ hostname }: URL) => hostname.replace(/^\[(.*)\]$/, "$1");

const targetOf = (address: string | undefined) => {
  const url = URL.parse(address ?? "");

  return url === null || url.hostname === ""
    ? undefined
    : {
        url,
        host: hostOf(url),
        port: Number(url.port || 80),
      };
};

const reason = (error: Error) =>
  error.message.includes("is not allowed") ? notPublic : error.message;

export const startPublicProxy = async (alsoReach: ReadonlyArray<string>) => {
  const refused = new Map<string, string>();
  const agentFor = ({ host, port }: { readonly host: string; readonly port: number }) =>
    alsoReach.includes(`${host}:${port}`) ? direct : globalHttpAgent;

  const server = createServer((incoming, outgoing) => {
    const target = targetOf(incoming.url);

    if (target === undefined || target.url.protocol !== "http:") {
      outgoing.writeHead(400).end();
      return;
    }
    const { "proxy-connection": _, ...headers } = incoming.headers;
    const onward = request(
      target.url,
      { method: incoming.method, headers, agent: agentFor(target) },
      (answer) => {
        refused.delete(target.host);
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
        pipeline(answer, outgoing, () => undefined);
      },
    );

    onward.on("error", (error) => {
      refused.set(target.host, reason(error));
      outgoing.destroy();
    });
    pipeline(incoming, onward, () => undefined);
  });

  server.on("connect", (incoming: IncomingMessage, socket: Duplex, head: Buffer) => {
    const target = targetOf(`http://${incoming.url}`);

    socket.on("error", () => socket.destroy());
    if (target === undefined) {
      socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    const { host, port } = target;
    const onward = agentFor(target).createConnection({ host, port });

    if (onward === null || onward === undefined) {
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      return;
    }
    onward.once("connect", () => {
      refused.delete(host);
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      onward.write(head);
      onward.pipe(socket);
      socket.pipe(onward);
    });
    onward.on("error", (error) => {
      refused.set(host, reason(error));
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    });
    onward.on("close", () => socket.destroy());
    socket.on("close", () => onward.destroy());
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();

  if (address === null || typeof address === "string" || isIP(address.address) === 0) {
    throw new Error("The proxy has no port");
  }

  return {
    address: `http://127.0.0.1:${address.port}`,
    whyRefused: (url: URL) => refused.get(hostOf(url)),
  };
};
