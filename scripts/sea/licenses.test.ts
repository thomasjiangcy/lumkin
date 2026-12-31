import { expect, it } from "vitest";

import { licenses } from "./licenses.ts";

it("finds a license text for everything Lumkin ships, and says where its source is", () => {
  const said = licenses();

  expect(said).toMatch(/^Lumkin\n\nMIT License\n\nCopyright \(c\) 2026 Thomas Jiang\n/);
  expect(said).toContain(`Node.js ${process.versions.node} (MIT, and others)`);
  expect(said).toMatch(
    /^FFmpeg \S+ \(LGPL-2\.1-or-later\)\n {2}https:\/\/ffmpeg\.org\/releases\//m,
  );
  expect(said).toMatch(/^effect \S+ \(MIT\)$/m);
  expect(said).toMatch(/^libheif-js \S+ \(LGPL-3\.0\)$/m);
  expect(said).toMatch(/^mpg123-decoder \S+ \(MIT\)$/m);
  expect(said).toContain("Copyright (c) Ethan Halsall");
  expect(said).toMatch(
    /^@img\/sharp-libvips-\S+ \S+ \(\S+\)\n {2}https:\/\/github\.com\/lovell\//m,
  );
  expect(said).toContain("GNU LESSER GENERAL PUBLIC LICENSE\n                       Version 3");
  expect(said).toContain("GNU GENERAL PUBLIC LICENSE\n                       Version 3");
});
