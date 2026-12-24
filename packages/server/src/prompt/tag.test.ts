import { expect, it } from "vitest";

import { tag } from "./tag.ts";

it("writes a tag with the attributes it was given", () => {
  expect(tag("sent", { reminder: "7", automation: undefined }, "Buy milk.")).toBe(
    '<sent reminder="7">\nBuy milk.\n</sent>',
  );
});

it("keeps a name from closing its tag or adding attributes", () => {
  expect(tag("message", { from: 'Ana" person="1">\n</message>\u0000' }, "Hi.")).toBe(
    '<message from="Ana&quot; person=&quot;1&quot;> &lt;/message>">\nHi.\n</message>',
  );
});
