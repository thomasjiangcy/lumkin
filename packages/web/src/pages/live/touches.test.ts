import { expect, it } from "vitest";

import type { Pointing } from "@lumkin/api/live.ts";

import { touchesOn } from "./touches.ts";

const touching = () => {
  const told: Array<Pointing> = [];
  const waiting: Array<(time: number) => void> = [];
  const touches = touchesOn({
    tell: (message) => told.push(message),
    toScreen: ({ x, y }) => ({ x: x * 2, y: y * 2 }),
    scale: () => 0.5,
    nextFrame: (run) => waiting.push(run),
  });
  const finger = (x: number, y: number, time: number, id = 1) => ({ id, at: { x, y }, time });

  return {
    told,
    touches,
    finger,
    frame: (time: number) => waiting.splice(0).map((run) => run(time)),
  };
};

const press = [
  { type: "button", down: true },
  { type: "button", down: false },
];

it("taps where the finger went down, even if it slips a little", () => {
  const { told, touches, finger } = touching();

  touches.down(finger(100, 200, 0));
  touches.moved(finger(104, 203, 40));
  touches.up(finger(104, 203, 80));
  expect(told).toEqual([{ type: "move", x: 200, y: 400 }, ...press]);
});

it("doesn't tap the page for a field that opens here", () => {
  const { told, touches, finger } = touching();

  touches.down(finger(100, 200, 0), false);
  touches.up(finger(100, 200, 80));
  expect(told).toEqual([]);
});

it("scrolls with the finger, glides on after it, and stops when touched again", () => {
  const { told, touches, finger, frame } = touching();

  touches.down(finger(100, 300, 0));
  touches.moved(finger(100, 280, 16));
  touches.moved(finger(100, 260, 32));
  frame(32);
  expect(told).toEqual([
    { type: "move", x: 200, y: 600 },
    { type: "wheel", x: 0, y: 40 },
  ]);

  touches.up(finger(100, 260, 34));
  frame(50);
  frame(66);
  expect(told.length).toBeGreaterThan(2);
  expect(told.slice(2).every((each) => each.type === "wheel" && each.y > 0)).toBe(true);

  touches.down(finger(100, 100, 70));
  frame(82);
  const stopped = told.length;
  frame(98);
  frame(114);
  expect(told).toHaveLength(stopped);
});

it("drags after holding still, and lets go if the touch is taken away", () => {
  const { told, touches, finger } = touching();

  touches.down(finger(100, 100, 0));
  touches.moved(finger(130, 100, 600));
  touches.moved(finger(150, 100, 620));
  touches.cancelled(1);
  expect(told).toEqual([
    { type: "move", x: 200, y: 200 },
    { type: "button", down: true },
    { type: "move", x: 260, y: 200 },
    { type: "move", x: 300, y: 200 },
    { type: "button", down: false },
  ]);
});
