import { spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const busyProgram = `
import { Effect } from "effect";
import { answerParent } from "./programs.ts";

const answer = () =>
  Effect.sync(() => {
    const until = Date.now() + 500;
    while (Date.now() < until);
    return { type: "answer" };
  });

Effect.runFork(answerParent(async () => answer));
`;

it("stops quietly when Lumkin goes away while it's working out an answer", async () => {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", busyProgram], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    serialization: "advanced",
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  const ended = once(child, "exit");
  const said = text(child.stderr!);

  child.send({});
  expect(await once(child, "message")).toMatchObject([{ type: "ready" }, undefined]);
  child.send({});
  await sleep(200);
  child.disconnect();

  expect(await ended).toEqual([null, "SIGKILL"]);
  expect(await said).toBe("");
});
