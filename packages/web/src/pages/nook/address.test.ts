import { expect, it } from "vitest";

import { addressOf, pathIn } from "./address.ts";

const id = "00000000-0000-4000-8000-000000000001";

it("gives each of a nook's screens an address, and finds it again", () => {
  for (const [path, address] of [
    ["/", `/nooks/${id}`],
    ["/items/3", `/nooks/${id}/items/3`],
    ["/done?by=day&n=2", `/nooks/${id}/done?by=day&n=2`],
    ["/a b", `/nooks/${id}/a%20b`],
    ["/search/100%", `/nooks/${id}/search/100%25`],
  ] as const) {
    expect(addressOf(id, path)).toBe(address);
    expect(addressOf(id, pathIn(id, address))).toBe(address);
  }
  expect(pathIn(id, `/nooks/${id}`)).toBe("/");
});

it("never shows an address outside the nook", () => {
  for (const path of [
    "",
    "items/3",
    "/../../sign-in",
    "/%2e%2e/%2E%2E/setup",
    "/..",
    "\\..\\..\\sign-in",
    "/..\\..\\sign-in",
    "https://example.com/",
    "javascript:alert(1)",
    `/${"a".repeat(3000)}`,
  ]) {
    expect(addressOf(id, path), path).toBeUndefined();
  }
});
