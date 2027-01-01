import { expect, it } from "vitest";

import { codecIn, readVideo } from "./video-message.ts";

const video = [0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0xda];
const message = Uint8Array.of(9, 1, 1, 0, 0, 1, 2, 0, 0, 0, 0, 3, 0, 4, 0, 0, 0, ...video);

it("reads a piece of video and which frame it belongs to", () => {
  const { data, ...about } = readVideo(message.subarray(1));

  expect(about).toEqual({ isWhole: true, frame: 258, band: 3, bands: 4 });
  expect([...data]).toEqual(video);
  expect(codecIn(data)).toBe("avc1.42c01f");
});
