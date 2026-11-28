import { createHash } from "node:crypto";

import { HttpServerResponse } from "effect/http";

/** A page with `body` and one inline script, which is the only script it may run. */
const page = (title: string, body: string, script: string) => {
  // It may only talk to Lumkin.
  const policy = [
    "default-src 'none'",
    `script-src 'sha256-${createHash("sha256").update(script).digest("base64")}'`,
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

  return HttpServerResponse.html(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
  </head>
  <body>
    <h1>${title}</h1>
${body}
    <script>${script}</script>
  </body>
</html>
`).pipe(
    HttpServerResponse.setHeaders({
      "content-security-policy": policy,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    }),
  );
};

const post = `
const post = (path, body) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
`;

export const signInPage = page(
  "Sign in to Lumkin",
  `    <p id="status" role="status">Sign in with your passkey.</p>
    <button id="sign-in" type="button">Sign in</button>`,
  `${post}
const status = document.getElementById("status");
const button = document.getElementById("sign-in");

button.addEventListener("click", async () => {
  button.disabled = true;

  try {
    const options = await post("/sign-in/options", {});
    const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(await options.json());
    const credential = await navigator.credentials.get({ publicKey });
    const signedIn = await post("/sign-in", { response: credential.toJSON() });

    if (signedIn.ok) {
      status.textContent = "Signed in.";
      button.hidden = true;
    } else {
      status.textContent = "That passkey wasn't accepted. Try again.";
      button.disabled = false;
    }
  } catch {
    status.textContent = "No passkey was used. Try again.";
    button.disabled = false;
  }
});
`,
);
