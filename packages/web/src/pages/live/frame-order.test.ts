import { expect, it } from "vitest";

import { frameOrder } from "./frame-order.ts";

const orderOf = (bands: number) => {
  const order = frameOrder<string>();
  order.clear(bands);

  return order;
};

it("gives frames in order, each once all its bands are there", () => {
  const order = orderOf(2);

  order.expect(1, 2);
  order.expect(1, 2);
  order.expect(2, 1);
  order.decoded(2, 0, "second");
  order.decoded(1, 1, "bottom");
  expect(order.ready()).toEqual([]);
  order.decoded(1, 0, "top");
  expect(order.ready()).toEqual([
    {
      frame: 1,
      parts: [
        { band: 1, picture: "bottom" },
        { band: 0, picture: "top" },
      ],
    },
    { frame: 2, parts: [{ band: 0, picture: "second" }] },
  ]);
  expect(order.ready()).toEqual([]);
});

it("passes over a frame it can't decode, so the video keeps coming", () => {
  const order = orderOf(1);

  order.expect(1, 1);
  order.passOver(1);
  expect(order.ready()).toEqual([{ frame: 1, parts: [] }]);
});

it("hands back the pictures it won't show", () => {
  const order = orderOf(2);

  order.expect(1, 2);
  order.decoded(1, 0, "top");
  expect(order.clear()).toEqual(["top"]);
  expect(order.decoded(1, 1, "late")).toBe(false);
});

it("is stuck until there's a picture, also when starting over fails", () => {
  const order = orderOf(1);

  expect(order.isStuck()).toBe(true);
  order.expect(1, 1);
  expect(order.isStuck()).toBe(false);
  order.decoded(1, 0, "picture");
  order.ready();
  expect(order.isStuck()).toBe(false);

  order.clear();
  expect(order.isStuck()).toBe(true);
  order.expect(2, 1);
  order.clear();
  expect(order.isStuck()).toBe(true);
  expect(order.isStuck()).toBe(true);

  order.expect(3, 1);
  expect(order.isStuck()).toBe(false);
  expect(order.isStuck()).toBe(true);
  order.decoded(3, 0, "picture");
  order.ready();
  expect(order.isStuck()).toBe(false);
});
