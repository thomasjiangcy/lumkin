import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { text } from "node:stream/consumers";

export interface Received {
  readonly token: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

export const applePush = async () => {
  const received: Array<Received> = [];
  const refusals = new Map<string, { readonly status: number; readonly reason: string }>();
  const server = createServer(async (request, response) => {
    const token = request.url?.replace("/3/device/", "") ?? "";

    received.push({ token, headers: request.headers, body: await text(request) });
    const refused = refusals.get(token);

    response
      .writeHead(refused?.status ?? 200)
      .end(refused === undefined ? "" : JSON.stringify({ reason: refused.reason }));
  }).listen(0, "127.0.0.1");

  await once(server, "listening");
  const address = server.address();
  const port = typeof address === "object" ? address?.port : undefined;

  return {
    url: `http://127.0.0.1:${port}`,
    to: (token: string) => received.filter((each) => each.token === token),
    refuse: (token: string, status: number, reason: string) =>
      refusals.set(token, { status, reason }),
    accept: (token: string) => refusals.delete(token),
    close: () => server.close(),
  };
};
