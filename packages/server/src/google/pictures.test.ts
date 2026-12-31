import { expect, it } from "vitest";

import { withPicturesMarked } from "./pictures.ts";

it("marks where each picture is, and leaves its code out", () => {
  expect(
    withPicturesMarked(
      [
        "# Japan",
        "",
        "![][image1] We land here, then ![The *hotel*][image2].",
        "Here again: ![][image1]",
        "![](data:image/png;base64,iVBORw0KGgo=)",
        "",
        "[image1]: <data:image/png;base64,iVBORw0KGgo=>",
        "",
        "[image2]: <data:image/jpeg;base64,/9j/4AAQ+/==>",
        "",
      ].join("\n"),
    ),
  ).toBe(
    [
      "# Japan",
      "",
      "[picture 1] We land here, then [picture 2: The *hotel*].",
      "Here again: [picture 1]",
      "[picture 3]",
    ].join("\n"),
  );
});

it("leaves links and everything that isn't a picture's code alone", () => {
  const text = "See [the map][map] and ![][gone].\n\n[map]: https://example.com/map";

  expect(withPicturesMarked(text)).toBe(text);
});
