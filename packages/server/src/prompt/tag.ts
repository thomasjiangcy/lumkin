export const untagged = (text: string) => text.replaceAll("<", "&lt;");

export const onOneLine = (text: string) =>
  untagged(text)
    .replace(/[\s\p{C}]+/gu, " ")
    .trim();

const inAttribute = (text: string) =>
  untagged(text).replaceAll('"', "&quot;").replace(/\s+/gu, " ").replace(/\p{C}/gu, "").trim();

export type Attributes = Readonly<Record<string, string | number | undefined>>;

export const openTag = (name: string, attributes: Attributes) => {
  const written = Object.entries(attributes).flatMap(([key, value]) =>
    value === undefined ? [] : [` ${key}="${inAttribute(String(value))}"`],
  );

  return `<${name}${written.join("")}>`;
};

export const closeTag = (name: string) => `</${name}>`;

export const tag = (name: string, attributes: Attributes, text: string) =>
  `${openTag(name, attributes)}\n${text}\n${closeTag(name)}`;
