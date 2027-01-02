import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Socket } from "node:net";

import { Deferred, Effect, Stream } from "effect";

import { Egress } from "#egress/egress.ts";
import { allCertificates, ownCertificate } from "#egress/trusting.ts";
import { serverNameIn } from "./server-name.ts";

const magic = Buffer.from("SMOLMEG2");
const familyAt = magic.length + 32 + 16 + 16;
const addressAt = familyAt + 1 + 2;
const addressSizes = new Map([
  [4, 4],
  [6, 16],
]);
const longestOpening = addressAt + 16 + 2 + 8192;
const mostConnections = 500;
const asksWithin = 5000;

const direct = 0;
const refused = 1;
const redirected = 2;

type Asked = "more" | "unknown" | { readonly opening: Buffer };

const readAsked = (said: Buffer, token: Buffer): Asked => {
  if (said.length < addressAt) {
    return "more";
  }
  const size = addressSizes.get(said.readUInt8(familyAt));
  const isOurs =
    said.subarray(0, magic.length).equals(magic) &&
    timingSafeEqual(said.subarray(magic.length, magic.length + token.length), token);

  if (!isOurs || size === undefined) {
    return "unknown";
  }
  const openingAt = addressAt + size + 2;

  if (said.length < openingAt) {
    return "more";
  }
  const end = openingAt + said.readUInt16BE(openingAt - 2);

  return end > longestOpening
    ? "unknown"
    : said.length < end
      ? "more"
      : { opening: said.subarray(openingAt) };
};

const answering =
  (token: Buffer, isCaught: (host: string) => boolean, take: (connection: Socket) => void) =>
  (connection: Socket) => {
    let said = Buffer.alloc(0);
    const listen = (chunk: Buffer) => {
      said = Buffer.concat([said, chunk]);
      const asked = readAsked(said, token);

      if (asked === "more") {
        return;
      }
      connection.off("data", listen);
      connection.setTimeout(0);
      if (asked === "unknown") {
        connection.end(Buffer.of(refused));
        return;
      }
      const host = serverNameIn(asked.opening);

      if (host === undefined || !isCaught(host)) {
        connection.end(Buffer.of(direct));
        return;
      }
      connection.pause();
      connection.unshift(asked.opening);
      connection.write(Buffer.of(redirected));
      take(connection);
    };

    connection.on("error", () => connection.destroy());
    connection.setTimeout(asksWithin, () => connection.destroy());
    connection.on("data", listen);
  };

export const catching = Effect.fn("work.catching")(function* (folder: string) {
  const { certificate, open } = yield* Egress;
  const { hosts, take } = yield* open(folder);
  const token = randomBytes(32);
  const ready = yield* Deferred.make<void>();
  let caught: ReadonlyArray<string> = [];

  const server = yield* Effect.acquireRelease(
    Effect.sync(() => createServer(answering(token, (host) => caught.includes(host), take))),
    (server) => Effect.sync(() => server.close()),
  );

  server.maxConnections = mostConnections;
  const port = yield* Effect.callback<number>((resume) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      resume(Effect.succeed(typeof address === "object" && address !== null ? address.port : 0));
    });
  });

  yield* hosts.pipe(
    Stream.runForEach((names) => {
      caught = names;

      return Deferred.succeed(ready, undefined);
    }),
    Effect.forkScoped,
  );
  yield* Deferred.await(ready);

  return { address: `127.0.0.1:${port}`, token: token.toString("hex"), certificate };
});

export const trusted = (certificate: string) =>
  [
    `cat > ${ownCertificate} <<'END'`,
    certificate.trim(),
    "END",
    `update-ca-certificates > /dev/null 2>&1 && [ -s ${allCertificates} ]`,
  ].join("\n");
