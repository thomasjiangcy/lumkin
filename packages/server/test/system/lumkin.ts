import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Effect } from "effect";

/** `LUMKIN_EXECUTABLE`, such as `dist/lumkin`, runs a built executable instead of the source. */
const executable = process.env["LUMKIN_EXECUTABLE"];

export const target = executable === undefined ? "source" : "executable";

const serverPackage = fileURLToPath(new URL("../..", import.meta.url));

const start = (args: ReadonlyArray<string>, env: Record<string, string>) => {
  const [file, ...first] =
    executable === undefined ? [process.execPath, "src/main.ts"] : [resolve(executable)];

  return spawn(file ?? "", [...first, ...args], {
    cwd: serverPackage,
    // Only what a login shell would have, so settings from this test run don't leak in.
    env: { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

export interface Exited {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs `lumkin` with these arguments until it exits. */
export const run = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  Effect.callback<Exited>((resume) => {
    const child = start(args, env);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("close", (code) => resume(Effect.succeed({ code, stdout, stderr })));

    return Effect.sync(() => child.kill("SIGKILL"));
  });

const freePort = Effect.callback<number>((resume) => {
  const probe = createServer().listen(0, () => {
    const address = probe.address();
    probe.close(() =>
      resume(
        typeof address === "object" && address !== null
          ? Effect.succeed(address.port)
          : Effect.die("No port was given"),
      ),
    );
  });
});

/**
 * Starts `lumkin serve` and waits until it listens. It is killed when the scope closes. Its
 * `LUMKIN_URL` is where it listens, on localhost, which browsers allow passkeys on.
 */
export const serve = Effect.fnUntraced(function* (env: Record<string, string>) {
  const port = yield* freePort;
  const url = `http://localhost:${port}`;
  const child = start(["serve"], { LUMKIN_PORT: String(port), LUMKIN_URL: url, ...env });
  const output = { stdout: "", stderr: "" };
  const closed = new Promise<number | null>((done) => child.on("close", done));

  child.stdout.on("data", (chunk: Buffer) => (output.stdout += chunk.toString()));
  yield* Effect.addFinalizer(() => Effect.sync(() => child.kill("SIGKILL")));
  yield* Effect.promise(
    () =>
      new Promise<void>((listening, failed) => {
        // Logs go to stderr.
        child.stderr.on("data", (chunk: Buffer) => {
          output.stderr += chunk.toString();

          if (output.stderr.includes("Listening on")) {
            listening();
          }
        });
        void closed.then(() => failed(new Error(`Stopped before listening:\n${output.stderr}`)));
      }),
  );

  return {
    url,
    /** Sends SIGTERM, and waits for it to exit. */
    stop: Effect.promise(async (): Promise<Exited> => {
      child.kill("SIGTERM");

      return { code: await closed, ...output };
    }),
  };
});
