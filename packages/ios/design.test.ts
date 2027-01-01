import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";

import { en } from "../words/src/en.ts";
import { filesFor } from "./design.ts";

const screens = ["{Lumkin,Shared}/**/*.swift", "../mac/Lumkin/**/*.swift"];
const at = (path: string) => readFileSync(join(import.meta.dirname, path), "utf8");

it("has the values and flame that DESIGN.md and the page have; run pnpm tokens after changing them", () => {
  for (const [name, text] of Object.entries(filesFor(at("../../DESIGN.md")))) {
    expect(at(`Shared/Design/${name}`), name).toBe(text);
  }
});

it("says everything on a screen in the language Lumkin is set to", () => {
  const phones = /String\(\s*localized:|Calendar\.current|Locale\.current/g;
  const found = globSync(screens, {
    cwd: import.meta.dirname,
    exclude: ["Shared/Words/**"],
  }).flatMap((path) => [...at(path).matchAll(phones)].map(([value]) => `${path}: ${value}`));

  expect(found).toEqual([]);
});

it("asks for a permission in the words the page and Telegram share", () => {
  const project = at("Lumkin.xcodeproj/project.pbxproj");

  for (const asked of [en.permissionsCamera, en.permissionsMicrophone, en.permissionsSavePhotos]) {
    expect(project).toContain(`= "${asked}";`);
  }
});

it("takes every colour, font and size on a screen from DESIGN.md", () => {
  const own =
    /\.(?:red|orange|yellow|green|mint|teal|cyan|blue|indigo|purple|pink|brown|gray|black|white|accentColor)\b|(?:foregroundStyle|tint|fill|background)\((?:Color)?\.(?:primary|secondary|tertiary)|(?<!UI|NS|Device)Color\(|\.font\(\.(?!lumkin)|Font\.|systemFont|(?:padding|cornerRadius|spacing)(?:\(|: )(?:\.\w+, )?[1-9]/g;
  const found = globSync(screens, {
    cwd: import.meta.dirname,
    exclude: ["Shared/Design/**"],
  }).flatMap((path) => [...at(path).matchAll(own)].map(([value]) => `${path}: ${value}`));

  expect(found).toEqual([]);
});
