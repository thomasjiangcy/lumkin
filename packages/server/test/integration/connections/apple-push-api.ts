import { createServer } from "node:http";
import { createDecipheriv, generateKeyPairSync, verify } from "node:crypto";

import { Effect, Redacted } from "effect";

import { ApplePush } from "#connections/apple-push.ts";

export interface Pushed {
  readonly token: string;
  readonly topic: string;
  readonly id: string;
  readonly aps: Record<string, unknown>;
  readonly sealed: string;
}

export const opened = (key: string, sealed: string) => {
  const bytes = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(key, "base64"),
    bytes.subarray(0, 12),
  ).setAuthTag(bytes.subarray(-16));

  return JSON.parse(
    Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString("utf8"),
  );
};

export const startApplePush = Effect.acquireRelease(
  Effect.promise(async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const key = {
      id: "ABCDE12345",
      key: Redacted.make(privateKey.export({ type: "pkcs8", format: "pem" }).toString()),
    };
    const pushed: Array<Pushed> = [];
    const busy = new Set<string>();
    const refusing = new Set<"production" | "sandbox">();
    const answers: Array<{ readonly status: number; readonly reason: string }> = [];

    const accepts = (authorization: string) => {
      const [header = "", claims = "", signature = ""] = authorization
        .replace(/^Bearer /i, "")
        .split(".");
      const part = (text: string) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));

      return (
        verify(
          "sha256",
          Buffer.from(`${header}.${claims}`),
          { key: publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(signature, "base64url"),
        ) &&
        part(header).kid === key.id &&
        part(claims).iss === "TEAM123456"
      );
    };

    const server = createServer((request, response) => {
      let text = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        text += chunk;
      });
      request.on("end", () => {
        const environment = request.url?.startsWith("/sandbox/") ? "sandbox" : "production";
        const token = (request.url ?? "").replace(/^.*\/3\/device\//, "");
        const answer = !accepts(request.headers.authorization ?? "")
          ? { status: 403, reason: "InvalidProviderToken" }
          : refusing.has(environment)
            ? { status: 403, reason: "BadEnvironmentKeyInToken" }
            : /^0+$/.test(token)
              ? { status: 400, reason: "BadDeviceToken" }
              : busy.has(token)
                ? { status: 429, reason: "TooManyRequests" }
                : answers.shift();

        if (answer !== undefined) {
          response.writeHead(answer.status, { "content-type": "application/json" });
          response.end(JSON.stringify({ reason: answer.reason }));
          return;
        }
        const { aps, sealed } = JSON.parse(text);

        pushed.push({
          token,
          topic: String(request.headers["apns-topic"]),
          id: String(request.headers["apns-collapse-id"]),
          aps,
          sealed,
        });
        response.writeHead(200);
        response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const url = `http://127.0.0.1:${address === null || typeof address === "string" ? 0 : address.port}`;

    return {
      key,
      pushed,
      busy,
      refusing,
      answers,
      layer: ApplePush.layerAt({ production: url, sandbox: `${url}/sandbox` }),
      stop: () => server.close(),
    };
  }),
  ({ stop }) => Effect.sync(stop),
);
