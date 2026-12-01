import { createHash } from "node:crypto";
import { createServer } from "node:http";

import { Effect } from "effect";

/** What OpenAI was asked for at its token endpoint, oldest first. */
export type Grant = Readonly<Record<string, string>>;

interface Authorized {
  readonly challenge: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scope: string;
}

/**
 * Stands in for OpenAI's sign-in, as far as Lumkin uses it: the owner signing in on its site, and
 * its token endpoint, where codes and refresh tokens are exchanged. Each refresh token works once.
 */
export const startIssuer = Effect.acquireRelease(
  Effect.promise(async () => {
    const grants: Array<Grant> = [];
    const codes = new Map<string, Authorized>();
    const refreshTokens = new Map<string, { clientId: string; scope: string }>();
    // Issued per host, so signing in again from it gets the same one.
    const clients = new Map<string, string>();
    let issued = 0;

    const tokens = (clientId: string, scope: string) => {
      issued += 1;
      const refresh = `refresh-${issued}`;
      refreshTokens.set(refresh, { clientId, scope });

      return {
        access_token: `access-${issued}`,
        refresh_token: refresh,
        token_type: "Bearer",
        expires_in: 3600,
        scope,
      };
    };

    const answer = (form: URLSearchParams) => {
      const grant = form.get("grant_type");

      if (form.get("resource") !== "https://api.openai.com/v1") {
        return undefined;
      }
      if (grant === "authorization_code") {
        const authorized = codes.get(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        const challenge = createHash("sha256").update(verifier).digest("base64url");

        codes.delete(form.get("code") ?? "");

        return authorized !== undefined &&
          authorized.challenge === challenge &&
          authorized.clientId === form.get("client_id") &&
          authorized.redirectUri === form.get("redirect_uri")
          ? tokens(authorized.clientId, authorized.scope)
          : undefined;
      }
      if (grant === "refresh_token") {
        const token = form.get("refresh_token") ?? "";
        const known = refreshTokens.get(token);

        refreshTokens.delete(token);

        return known !== undefined && known.clientId === form.get("client_id")
          ? tokens(known.clientId, known.scope)
          : undefined;
      }

      return undefined;
    };

    const server = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.on("end", () => {
        if (request.method !== "POST" || request.url !== "/api/accounts/oauth/token") {
          response.writeHead(404).end();
          return;
        }

        const form = new URLSearchParams(body);
        grants.push(Object.fromEntries(form));
        const granted = answer(form);

        response
          .writeHead(granted === undefined ? 400 : 200, { "content-type": "application/json" })
          .end(JSON.stringify(granted ?? { error: "invalid_grant" }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    return {
      url: `http://127.0.0.1:${port}`,
      grants,
      /**
       * The owner signs in at `url`, and their browser is sent on to the address this returns.
       * `scope` is what they allow, all that was asked for if left out.
       */
      signIn: (url: string, options: { readonly scope?: string } = {}) => {
        const asked = new URL(url).searchParams;
        const host = asked.get("ext_agent_host_id") ?? "";
        const clientId = clients.get(host) ?? `oaiapp-${clients.size + 1}`;
        const scope = options.scope ?? asked.get("scope") ?? "";
        const code = `code-${codes.size + issued + 1}`;
        const redirectUri = asked.get("redirect_uri") ?? "";

        clients.set(host, clientId);
        codes.set(code, {
          challenge: asked.get("code_challenge") ?? "",
          clientId,
          redirectUri,
          scope,
        });

        const callback = new URL(redirectUri);
        callback.search = new URLSearchParams({
          code,
          scope,
          state: asked.get("state") ?? "",
          client_id: clientId,
        }).toString();

        return callback.href;
      },
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }),
  (issuer) => Effect.promise(issuer.close),
);
