import { createEmulator } from "emulate";
import { Effect } from "effect";

import { GoogleSetup } from "#connections/google-setup.ts";
import { everything } from "#google/permissions.ts";

export const client = {
  clientId: "123456789012-lumkin.apps.googleusercontent.com",
  secret: "GOCSPX-shared",
};

export type Seeded = {
  readonly user_email: string;
  readonly id: string;
  readonly thread_id: string;
  readonly from?: string;
  readonly to?: string;
  readonly cc?: string;
  readonly bcc?: string;
  readonly subject?: string;
  readonly body_text?: string;
  readonly body_html?: string;
  readonly message_id?: string;
  readonly raw?: string;
  readonly date?: string;
  readonly label_ids: ReadonlyArray<string>;
};

const welcome = (email: string, name: string): Seeded => ({
  user_email: email,
  id: `welcome-${name}`,
  thread_id: `welcome-${name}`,
  from: "hello@example.com",
  to: email,
  subject: `Welcome ${name}`,
  body_text: `Hello, ${name}.`,
  label_ids: ["INBOX"],
});

export const startGoogleApi = (
  returnAddress: string,
  messages: ReadonlyArray<Seeded> = [
    welcome("ana@example.com", "Ana"),
    welcome("bo@example.com", "Bo"),
  ],
) =>
  Effect.acquireRelease(
    Effect.promise(() =>
      createEmulator({
        service: "google",
        port: 0,
        seed: {
          google: {
            users: [{ email: "ana@example.com" }, { email: "bo@example.com" }],
            messages,
            strict_scopes: true,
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

export const googleSetupAt = (
  url: string,
  calendarUrl = "http://127.0.0.1:9",
  sendingUrl = "http://127.0.0.1:9",
  driveUrl = "http://127.0.0.1:9",
) =>
  GoogleSetup.layerAt({
    authorize: `${url}/o/oauth2/v2/auth`,
    token: `${url}/oauth2/token`,
    revoke: `${url}/oauth2/revoke`,
    userinfo: `${url}/oauth2/v2/userinfo`,
    gmailSending: sendingUrl,
    mail: `${url}/gmail/v1`,
    calendar: calendarUrl,
    drive: `${driveUrl}/drive/v3`,
    sheets: `${driveUrl}/v4`,
    turnOn: `${driveUrl}/flows/enableapi`,
  });

export const consent = (
  address: string,
  email: string,
  {
    already = everything,
    refused,
  }: { readonly already?: ReadonlyArray<string>; readonly refused?: RegExp } = {},
) =>
  Effect.promise(async () => {
    const asked = new URL(address);
    const params = asked.searchParams;
    const response = await fetch(`${asked.origin}/o/oauth2/v2/auth/callback`, {
      method: "POST",
      body: new URLSearchParams({
        email,
        redirect_uri: params.get("redirect_uri") ?? "",
        scope: [...new Set([...(params.get("scope") ?? "").split(" "), ...already])]
          .filter((scope) => refused?.test(scope) !== true)
          .join(" "),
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
