import { execFile } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { createTestHarness } from "wrangler";

import { appAttest } from "./stand-in-app-attest.ts";
import { applePush } from "./stand-in-apple-push.ts";

const folder = join(import.meta.dirname, "..");
const config = join(folder, "wrangler.jsonc");
const certificate = /-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----/gs;

const built = async (root: string) => {
  const output = await mkdtemp(join(tmpdir(), "lumkin-relay-"));
  const program = join(output, "worker.js");

  await promisify(execFile)(
    join(folder, "node_modules/.bin/wrangler"),
    ["deploy", "--dry-run", "--config", config, "--outdir", output],
    { env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: output } },
  );
  const code = await readFile(program, "utf8");
  const roots = code.match(certificate) ?? [];

  if (roots.length !== 1) {
    throw new Error(`The relay carries ${roots.length} certificates, and should carry Apple's.`);
  }
  await writeFile(
    program,
    code.replace(certificate, () => root.trim().replaceAll("\n", "\\n")),
  );

  return output;
};

export const sealingKey = (id: string) => ({ id, key: randomBytes(32).toString("base64") });

export const runningRelay = async () => {
  const apple = await applePush();
  const certificates = await appAttest();
  const output = await built(certificates.root);
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const keys = [sealingKey("2"), sealingKey("1")];
  const team = "TEAM123456";
  const worker = {
    configPath: config,
    prebuiltWorkerDir: output,
    vars: { APPLE_PUSH_URL: apple.url },
    secrets: {
      APPLE_TEAM: team,
      APPLE_KEY_ID: "KEY1234567",
      APPLE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      SEALING_KEYS: JSON.stringify(keys),
    },
  };
  const server = createTestHarness({ workers: [worker] });

  const { url } = await server.listen();

  return {
    url: url.origin,
    apple,
    certificates,
    keys,
    publicKey,
    app: `${team}.io.github.thomasjiangcy.lumkin`,
    logs: () => JSON.stringify(server.getLogs()),
    restart: (appleKeyId = worker.secrets.APPLE_KEY_ID) =>
      server.update({
        workers: [{ ...worker, secrets: { ...worker.secrets, APPLE_KEY_ID: appleKeyId } }],
      }),
    ask: (path: string, body?: unknown, headers: Record<string, string> = {}) =>
      server.fetch(
        `https://push.heylumkin.com${path}`,
        body === undefined
          ? { headers }
          : {
              method: "POST",
              headers,
              body: typeof body === "string" ? body : JSON.stringify(body),
            },
      ),
    close: async () => {
      await server.close();
      apple.close();
      await rm(output, { recursive: true });
    },
  };
};
