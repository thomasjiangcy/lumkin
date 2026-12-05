import { parentPort, workerData } from "node:worker_threads";

import { Sandbox, SandboxError } from "@earendil-works/djs";

export type Started = { readonly code: string; readonly functions: ReadonlyArray<string> };

export type FromWorker =
  | { readonly type: "call"; readonly id: number; readonly name: string; readonly args: unknown }
  | { readonly type: "done"; readonly output: ReadonlyArray<string>; readonly value: unknown }
  | { readonly type: "failed"; readonly output: ReadonlyArray<string>; readonly message: string };

export type ToWorker =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly message: string };

const memoryLimit = 64 * 1024 * 1024;
// About ten seconds of computing without waiting on a call.
const maxFuel = 8_000_000_000;

const shown = (value: unknown) => {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Error) {
    return `${value.name}: ${value.message}`;
  }
  return JSON.stringify(value) ?? String(value);
};

const problems: Partial<Record<SandboxError["kind"], string>> = {
  fuel: "The script computed for too long without waiting on a call.",
  memory: "The script used too much memory.",
};

const run = async ({ code, functions }: Started) => {
  const port = parentPort;

  if (port === null) {
    return;
  }

  const waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let next = 0;

  port.on("message", (answer: ToWorker) => {
    const call = waiting.get(answer.id);
    waiting.delete(answer.id);

    if (answer.ok) {
      call?.resolve(answer.value);
    } else {
      call?.reject(new Error(answer.message));
    }
  });

  const caller = (name: string) => (args: unknown) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      port.postMessage({ type: "call", id, name, args } satisfies FromWorker);
    });

  const namespaces = new Map<string, Array<string>>();

  for (const name of functions) {
    const [namespace, member] = name.split(".");

    if (namespace !== undefined && member !== undefined) {
      namespaces.set(namespace, [...(namespaces.get(namespace) ?? []), member]);
    }
  }

  const output: Array<string> = [];
  const print = (...values: ReadonlyArray<unknown>) => {
    output.push(values.map(shown).join(" "));
  };

  const sandbox = await Sandbox.create({
    asyncFunctions: Object.fromEntries(functions.map((name) => [name, caller(name)])),
    typescript: true,
    jsonBoundary: true,
    memoryLimit,
    maxFuel,
    unhandledRejections: "ignore",
    console: { log: print, info: print, warn: print, error: print },
    missingMember: (namespace, member) =>
      namespaces.has(namespace)
        ? `${namespace} has no ${member}. It has ${namespaces.get(namespace)?.join(", ")}.`
        : undefined,
  });

  try {
    const value = await sandbox.runAsync(code);
    port.postMessage({ type: "done", output, value } satisfies FromWorker);
  } catch (error) {
    const message =
      error instanceof SandboxError
        ? (problems[error.kind] ?? error.message)
        : error instanceof Error
          ? error.message
          : String(error);
    port.postMessage({ type: "failed", output, message } satisfies FromWorker);
  } finally {
    sandbox.dispose();
  }
};

void run(workerData);
