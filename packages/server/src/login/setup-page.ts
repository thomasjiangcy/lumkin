import { createHash } from "node:crypto";

import { HttpServerResponse } from "effect/http";

// The token is after `#`, so it never reached the server. The page keeps it and takes it out of
// the address bar and history. Browsers turn the options to and from JSON themselves.
const script = `
const token = location.hash.slice(1);
history.replaceState(null, "", location.pathname);

const status = document.getElementById("status");
const button = document.getElementById("create");
const unusable = "This link doesn't work. It may have expired or been used. Run lumkin init for a new one.";
const post = (path, body) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

button.addEventListener("click", async () => {
  button.disabled = true;

  try {
    const options = await post("/setup/options", { token });

    if (!options.ok) {
      status.textContent = unusable;
      return;
    }

    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(await options.json());
    const credential = await navigator.credentials.create({ publicKey });
    const saved = await post("/setup", { token, response: credential.toJSON() });

    if (saved.ok) {
      status.textContent = "Done. You're Lumkin's owner.";
      button.hidden = true;
    } else if (saved.status === 403) {
      status.textContent = unusable;
    } else {
      status.textContent = "That passkey wasn't accepted. Try again.";
      button.disabled = false;
    }
  } catch {
    status.textContent = "No passkey was made. Try again.";
    button.disabled = false;
  }
});
`;

const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Set up Lumkin</title>
  </head>
  <body>
    <h1>Set up Lumkin</h1>
    <p id="status" role="status">Create a passkey to become Lumkin's owner.</p>
    <button id="create" type="button">Create a passkey</button>
    <script>${script}</script>
  </body>
</html>
`;

// Only this page's own script may run, and it may only talk to Lumkin.
const policy = [
  "default-src 'none'",
  `script-src 'sha256-${createHash("sha256").update(script).digest("base64")}'`,
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export const setupPage = HttpServerResponse.html(page).pipe(
  HttpServerResponse.setHeaders({
    "content-security-policy": policy,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
  }),
);
