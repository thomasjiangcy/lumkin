import { createServer } from "node:http";

import { Effect } from "effect";

export interface Seen {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | undefined;
  readonly body: Readonly<Record<string, unknown>>;
}

export const startPlatform = Effect.acquireRelease(
  Effect.promise(async () => {
    const seen: Array<Seen> = [];
    const codes = new Map<string, "pending" | "approved" | "denied">();
    const apps: Array<{ app_id: string; app_name: string }> = [];
    let registered = 0;
    let origin = "";

    const answer = (method: string, path: string, body: Readonly<Record<string, unknown>>) => {
      if (method === "POST" && path === "/getServiceKeys/register") {
        registered += 1;
        return [201, { client_id: `lumkin-${registered}`, token_endpoint_auth_method: "none" }];
      }
      if (method === "POST" && path === "/getServiceKeys/device/code") {
        const code = `device-${codes.size + 1}`;
        codes.set(code, "pending");
        return [
          200,
          {
            device_code: code,
            user_code: `CODE-${codes.size}`,
            verification_uri: `${origin}/device`,
            verification_uri_complete: `${origin}/device?user_code=CODE-${codes.size}`,
            expires_in: 600,
            interval: 0.05,
          },
        ];
      }
      if (method === "POST" && path === "/getServiceKeys/token") {
        const state = codes.get(String(body["device_code"]));
        return state === "approved"
          ? [200, { access_token: `access-${String(body["device_code"])}`, token_type: "Bearer" }]
          : [400, { error: state === "denied" ? "access_denied" : "authorization_pending" }];
      }
      if (method === "GET" && path === "/device") {
        return [200, { approve: true }];
      }
      if (method === "GET" && path === "/account/service/v1/apps") {
        return [200, { apps }];
      }
      if (method === "POST" && path === "/account/service/v1/apps") {
        const app = { app_id: `app-${apps.length + 1}`, app_name: String(body["app_name"]) };
        apps.push(app);
        return [200, { app_id: app.app_id }];
      }
      const key = /^\/account\/service\/v1\/apps\/([^/]+)\/keys$/.exec(path);
      if (method === "POST" && key !== null) {
        return [200, { raw_api_key: `key-for-${key[1]}`, app_id: key[1] }];
      }
      return [404, {}];
    };

    const server = createServer((request, response) => {
      let text = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        text += chunk;
      });
      request.on("end", () => {
        const method = request.method ?? "GET";
        const path = new URL(request.url ?? "/", "http://platform").pathname;
        const body: Record<string, unknown> =
          text === ""
            ? {}
            : request.headers["content-type"]?.includes("json") === true
              ? JSON.parse(text)
              : Object.fromEntries(new URLSearchParams(text));
        seen.push({ method, path, authorization: request.headers.authorization, body });
        const [status, answered] = answer(method, path, body);

        response
          .writeHead(Number(status), { "content-type": "application/json" })
          .end(JSON.stringify(answered));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    origin = `http://127.0.0.1:${port}`;

    return {
      url: origin,
      seen,
      apps,
      decide: (code: string, decision: "approved" | "denied") =>
        Effect.sync(() => codes.set(code, decision)),
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }),
  (platform) => Effect.promise(platform.close),
);
