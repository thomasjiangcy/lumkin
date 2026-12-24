import type { IncomingMessage } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createEmulator } from "emulate";
import { Effect, Schema } from "effect";

import { GoogleSetup } from "#connections/google-setup.ts";

export const client = { clientId: "lumkin.apps.googleusercontent.com", secret: "GOCSPX-shared" };

export const startGoogleApi = (returnAddress: string) =>
  Effect.acquireRelease(
    Effect.promise(() =>
      createEmulator({
        service: "google",
        port: 0,
        seed: {
          google: {
            users: [{ email: "ana@example.com" }, { email: "bo@example.com" }],
            oauth_clients: [
              {
                client_id: client.clientId,
                client_secret: client.secret,
                redirect_uris: [returnAddress],
              },
            ],
          },
        },
      }),
    ),
    (emulator) => Effect.promise(() => emulator.close()),
  );

const UserInfo = Schema.Struct({ email: Schema.String });

export const whoami = (googleUrl: string) => (request: IncomingMessage) => {
  const server = new McpServer({ name: "gmail", version: "1.0.0" });

  server.registerTool("whoami", { description: "Says whose account this is." }, async () => {
    const response = await fetch(`${googleUrl}/oauth2/v2/userinfo`, {
      headers: { authorization: request.headers.authorization ?? "" },
    });

    if (!response.ok) {
      return { content: [{ type: "text", text: "Not signed in." }], isError: true };
    }
    const { email } = Schema.decodeUnknownSync(UserInfo)(await response.json());

    return { content: [{ type: "text", text: email }] };
  });

  return server;
};

export const googleSetupAt = (url: string, mcpUrl: string, calendarUrl = "http://127.0.0.1:9") =>
  GoogleSetup.layerAt({
    authorize: `${url}/o/oauth2/v2/auth`,
    token: `${url}/oauth2/token`,
    revoke: `${url}/oauth2/revoke`,
    userinfo: `${url}/oauth2/v2/userinfo`,
    gmail: mcpUrl,
    mail: `${url}/gmail/v1`,
    calendar: calendarUrl,
  });

export const consent = (address: string, email: string) =>
  Effect.promise(async () => {
    const asked = new URL(address);
    const params = asked.searchParams;
    const response = await fetch(`${asked.origin}/o/oauth2/v2/auth/callback`, {
      method: "POST",
      body: new URLSearchParams({
        email,
        redirect_uri: params.get("redirect_uri") ?? "",
        scope: params.get("scope") ?? "",
        state: params.get("state") ?? "",
        nonce: "",
        client_id: params.get("client_id") ?? "",
        code_challenge: params.get("code_challenge") ?? "",
        code_challenge_method: params.get("code_challenge_method") ?? "",
      }),
      redirect: "manual",
    });

    return new URL(response.headers.get("location") ?? "").searchParams;
  });
