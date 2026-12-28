import { tsPlugin } from "@sveltejs/acorn-typescript";
import { type Comment, type Node, Parser } from "acorn";

import { Refused } from "./refused.ts";

const TypeScript = Parser.extend(tsPlugin());
const WithTags = Parser.extend(tsPlugin({ jsx: true }));

export type Source = { readonly tree: Node; readonly comments: ReadonlyArray<Comment> };

const reasonOf = (error: unknown) =>
  error instanceof RangeError
    ? "It's nested too deeply to read."
    : error instanceof Error
      ? error.message
      : String(error);

export const readSource = (path: string, code: string): Source => {
  const comments: Array<Comment> = [];

  try {
    const tree = (path.endsWith(".tsx") ? WithTags : TypeScript).parse(code, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: true,
      onComment: comments,
    });
    everyNode(tree, () => {});

    return { tree, comments };
  } catch (error) {
    const reason = reasonOf(error);
    const [, line = "", column = ""] = /\((\d+):(\d+)\)$/.exec(reason) ?? [];
    const text = code.split("\n")[Number(line) - 1]?.slice(Math.max(0, Number(column) - 60));

    throw new Refused(
      `${path}: ${reason}${text === undefined ? "" : `, near: ${text.trim().slice(0, 120)}`}`,
    );
  }
};

export const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && "start" in value;

export const everyNode = (value: unknown, visit: (node: Node) => void): void => {
  if (Array.isArray(value)) {
    value.forEach((each) => everyNode(each, visit));
  } else if (isNode(value)) {
    visit(value);
    Object.values(value).forEach((each) => everyNode(each, visit));
  }
};

export const lineOf = (node: Pick<Node, "loc">) => node.loc?.start.line ?? 0;

const imported = (node: Node) => {
  const from =
    "source" in node
      ? node.source
      : "argument" in node
        ? node.argument
        : Reflect.get(node, "expression");
  const literal = isNode(from) && "literal" in from ? from.literal : from;

  return isNode(literal) && "value" in literal ? String(literal.value) : undefined;
};

const importing = new Set([
  "ImportDeclaration",
  "ExportNamedDeclaration",
  "ExportAllDeclaration",
  "TSExternalModuleReference",
]);
const importingAnywhere = new Set(["ImportExpression", "TSImportType"]);

const switches = /\b(?:eslint|oxlint)\b|@ts-|@jsx|^\/\s*</;

export const problemsInSource = (
  path: string,
  { tree, comments }: Source,
  modules: ReadonlyArray<string>,
) => {
  const problems = comments
    .filter(({ value }) => switches.test(value))
    .map(
      (comment) =>
        `${path} line ${lineOf(comment)}: a comment can't switch checks off or change how the file is read.`,
    );
  const only =
    modules.length === 0
      ? "Functions can't import anything."
      : `Only ${modules.join(", ")} can be imported, at the top of the file.`;

  everyNode(tree, (node) => {
    const name = importing.has(node.type) ? imported(node) : undefined;

    if (
      importingAnywhere.has(node.type) ||
      (name !== undefined && !modules.includes(name)) ||
      node.type === "TSImportEqualsDeclaration"
    ) {
      problems.push(`${path} line ${lineOf(node)}: ${only}`);
    }
  });

  return problems;
};

export const hasDefaultExport = ({ tree }: Source) => {
  let found = false;

  everyNode(tree, (node) => {
    const exported = node.type === "ExportSpecifier" && "exported" in node ? node.exported : null;

    found ||=
      node.type === "ExportDefaultDeclaration" ||
      (isNode(exported) && "name" in exported && exported.name === "default");
  });

  return found;
};
