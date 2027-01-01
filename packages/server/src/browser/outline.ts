import { Schema } from "effect";

type Node = {
  readonly role: string;
  readonly name?: string;
  readonly text?: string;
  readonly children?: ReadonlyArray<Node | string>;
  readonly ref?: string;
  readonly cursor?: string;
  readonly url?: string;
  readonly placeholder?: string;
  readonly level?: number;
  readonly checked?: boolean | "mixed";
  readonly pressed?: boolean | "mixed";
  readonly disabled?: boolean;
  readonly expanded?: boolean;
  readonly selected?: boolean;
  readonly invalid?: boolean | string;
};

const State = Schema.optionalKey(Schema.Union([Schema.Boolean, Schema.Literal("mixed")]));

const Node: Schema.Codec<Node> = Schema.Struct({
  role: Schema.String,
  name: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  children: Schema.optionalKey(
    Schema.Array(Schema.Union([Schema.String, Schema.suspend((): Schema.Codec<Node> => Node)])),
  ),
  ref: Schema.optionalKey(Schema.String),
  cursor: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  placeholder: Schema.optionalKey(Schema.String),
  level: Schema.optionalKey(Schema.Number),
  checked: State,
  pressed: State,
  disabled: Schema.optionalKey(Schema.Boolean),
  expanded: Schema.optionalKey(Schema.Boolean),
  selected: Schema.optionalKey(Schema.Boolean),
  invalid: Schema.optionalKey(Schema.Union([Schema.Boolean, Schema.String])),
});

const decode = Schema.decodeUnknownSync(Schema.Array(Schema.Union([Schema.String, Node])));

const usable = new Set([
  "button",
  "checkbox",
  "combobox",
  "gridcell",
  "iframe",
  "link",
  "listbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "textbox",
  "treeitem",
]);
const onlyHolds = new Set(["generic", "list", "none", "paragraph", "presentation", "rowgroup"]);
const states = ["checked", "pressed", "disabled", "expanded", "selected", "invalid"] as const;
const longestUrl = 200;

const deeper = (lines: ReadonlyArray<string>) => lines.map((line) => `  ${line}`);

const refOf = ({ role, ref, cursor }: Node) =>
  ref !== undefined && (usable.has(role) || cursor === "pointer") ? ref : undefined;

const isText = (node: Node | string): boolean =>
  typeof node === "string" ||
  (refOf(node) === undefined && (node.children ?? []).every((child) => isText(child)));

const wordsIn = (node: Node | string): string =>
  typeof node === "string"
    ? node
    : [node.text ?? (node.children === undefined ? (node.name ?? "") : "")]
        .concat((node.children ?? []).map(wordsIn))
        .filter((words) => words !== "")
        .join(" ");

const facts = (node: Node) => [
  ...(refOf(node) === undefined ? [] : [`[${node.ref}]`]),
  ...states.flatMap((state) => {
    const value = node[state];

    return value === undefined || value === false
      ? []
      : [value === true ? state : `${state}: ${value}`];
  }),
  ...(node.placeholder === undefined ? [] : [`placeholder "${node.placeholder}"`]),
  ...(node.url === undefined
    ? []
    : [node.url.length > longestUrl ? `${node.url.slice(0, longestUrl)}…` : node.url]),
];

const linesOf = (node: Node | string): ReadonlyArray<string> => {
  if (typeof node === "string") {
    return [node];
  }
  const { role, name = "", text = "", children = [] } = node;
  const inside = children.flatMap(linesOf);

  if (role === "text") {
    return [text === "" ? name : text, ...inside];
  }
  if (role === "row" && isText(node)) {
    return [children.map(wordsIn).join(" | ")];
  }
  const about = facts(node);

  if (about.length === 0 && name === "" && (onlyHolds.has(role) || role.endsWith("cell"))) {
    return text === "" ? inside : [text, ...inside];
  }
  if (role === "listitem" && about.length === 0) {
    const lines = [...(text === "" ? [] : [text]), ...inside];

    return lines.length <= 1 ? lines.map((line) => `- ${line}`) : ["-", ...deeper(lines)];
  }
  if (about.length === 0 && name === "" && text === "" && inside.length === 0) {
    return [];
  }
  const shown = role === "heading" ? `heading ${node.level ?? ""}`.trim() : role;
  const said = [shown, ...(name === "" ? [] : [`"${name}"`]), ...about].join(" ");

  return [text === "" ? said : `${said}: ${text}`, ...deeper(inside)];
};

const hidden = "(hidden)";

const hiding = (node: Node | string, secrets: ReadonlySet<string>): Node | string =>
  typeof node === "string"
    ? node
    : {
        ...node,
        ...(node.text !== undefined && secrets.has(node.text) ? { text: hidden } : {}),
        ...(node.children === undefined
          ? {}
          : { children: node.children.map((child) => hiding(child, secrets)) }),
      };

const refsHolding = (node: Node | string, secrets: ReadonlySet<string>): ReadonlyArray<string> =>
  typeof node === "string"
    ? []
    : [
        ...(node.ref !== undefined && node.text !== undefined && secrets.has(node.text)
          ? [node.ref]
          : []),
        ...(node.children ?? []).flatMap((child) => refsHolding(child, secrets)),
      ];

export const refsOfSecrets = (snapshot: unknown, secrets: ReadonlySet<string>) =>
  secrets.size === 0 ? [] : decode(snapshot).flatMap((node) => refsHolding(node, secrets));

export const outlineOf = (snapshot: unknown, secrets: ReadonlySet<string> = new Set()) =>
  decode(snapshot)
    .map((node) => hiding(node, secrets))
    .flatMap(linesOf)
    .map((line) => line.replaceAll(/\s*\n\s*/g, " "))
    .filter((line) => line.trim() !== "")
    .join("\n");
