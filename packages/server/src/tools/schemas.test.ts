import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";
import { Predicate } from "effect";
import { Tool } from "effect/ai";

import { toToolkit } from "#thread/prompt.ts";
import type { RegisteredTool } from "./registry.ts";

const folder = fileURLToPath(new URL(".", import.meta.url));
const names = readdirSync(folder).flatMap((file) => /^([a-z-]+)\.ts$/u.exec(file)?.[1] ?? []);

const isTool = (value: unknown): value is RegisteredTool =>
  Predicate.hasProperty(value, "parameters") && Predicate.hasProperty(value, "run");

const untyped = (schema: unknown, path: string): ReadonlyArray<string> => {
  if (!Predicate.isObject(schema)) {
    return [];
  }
  const { properties, items, anyOf } = schema;

  return [
    ...("type" in schema || "anyOf" in schema || "enum" in schema || "$ref" in schema
      ? []
      : [path]),
    ...(Predicate.isObject(properties)
      ? Object.entries(properties).flatMap(([name, inner]) => untyped(inner, `${path}.${name}`))
      : []),
    ...(items === undefined ? [] : untyped(items, `${path}[]`)),
    ...(Array.isArray(anyOf) ? anyOf.flatMap((inner) => untyped(inner, path)) : []),
  ];
};

it("gives every argument a type, as OpenAI refuses a tool without", async () => {
  const modules = await Promise.all(names.map((name) => import(`./${name}.ts`)));
  const tools = modules.flatMap((module) => Object.values(module).filter(isTool));

  expect(tools.length).toBeGreaterThan(40);
  expect(
    Object.values(toToolkit(tools).tools).flatMap((tool) =>
      untyped(Tool.getJsonSchema(tool), tool.name),
    ),
  ).toEqual([]);
});
