import { expect, it } from "vitest";

import { uuid } from "#workbench/uuid.ts";
import { canReturnTo } from "./addresses.ts";

it("goes back after signing in, but only to Lumkin's own pages", () => {
  for (const path of [
    "/nooks",
    `/asks/${uuid(1)}`,
    "/live/main",
    `/live/${uuid(1)}`,
    `/nooks/${uuid(1)}`,
    `/nooks/${uuid(1)}/items/2?by=day`,
    `/download/${"a".repeat(64)}?name=x`,
  ]) {
    expect(canReturnTo(path), path).toBe(true);
  }
  for (const path of [
    "",
    "/",
    "/nooks/recipes",
    "/live/recipes",
    `//example.com/nooks/${uuid(1)}`,
    `https://example.com/nooks/${uuid(1)}`,
    `/asks/${uuid(1)}/more`,
    "/download/a",
  ]) {
    expect(canReturnTo(path), path).toBe(false);
  }
});
