import { expect, it } from "vitest";

import { memoryByProgram } from "./memory-use.ts";

const program = (pid: number, parent: number, name: string, own: number, shared = 0) => ({
  pid,
  parent,
  name,
  own,
  shared,
});

it("adds up each program, and counts what its processes share once", () => {
  const running = [
    program(1, 0, "systemd", 5),
    program(10, 1, "node-MainThread", 250),
    program(20, 10, "gvisor_sentry", 6, 2),
    program(21, 20, "gvisor_sentry", 1, 300),
    program(22, 21, "gvisor_sentry", 1, 300),
    program(30, 10, "gvisor_sentry", 6, 100),
    program(31, 30, "exe", 5),
    program(40, 1, "postgres", 10, 400),
    program(41, 40, "postgres", 20, 400),
    program(50, 1, "node-MainThread", 90),
  ];

  expect(memoryByProgram(running, 10, { bytes: 410, pids: [20, 21, 22, 30, 31] })).toEqual([
    { name: "postgres", bytes: 430 },
    { name: "Commands Lumkin is running", bytes: 410 },
    { name: "Lumkin itself", bytes: 250 },
    { name: "node-MainThread", bytes: 90 },
    { name: "systemd", bytes: 5 },
  ]);
});
