import { expect, it } from "vitest";

import { pageAt } from "./page.ts";

it("shortens a long title without breaking a character in two", () => {
  const url = "https://example.com";

  expect(pageAt(url, `${"a".repeat(199)}🔥 and more`)).toEqual({
    url,
    title: `${"a".repeat(199)}🔥`,
  });
  expect(pageAt(url, "Half \ud83d")).toEqual({ url, title: "Half \ufffd" });
  expect(pageAt(url, " ")).toEqual({ url });
});
