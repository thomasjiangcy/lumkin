import { Schema } from "effect";

export const Section = Schema.Struct({
  name: Schema.String,
  text: Schema.String,
  items: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export type Section = typeof Section.Type;

export type Sections = ReadonlyArray<Section>;

const itemsOf = ({ items = {} }: Section) => new Map(Object.entries(items));

const show = (section: Section) =>
  [`# ${section.name}`, section.text, ...itemsOf(section).values()]
    .filter((part) => part !== "")
    .join("\n");

export const render = (sections: Sections) => sections.map(show).join("\n\n");

const listed = (label: string, items: ReadonlyArray<string>) =>
  items.length === 0 ? [] : [`${label}:\n${items.join("\n")}`];

const changesIn = (before: Section, now: Section) => {
  const had = itemsOf(before);
  const has = [...itemsOf(now)];
  const gone = [...had.keys()].filter((name) => !itemsOf(now).has(name));
  const changes = [
    ...(before.text === now.text ? [] : [now.text]),
    ...(gone.length === 0 ? [] : [`No longer available: ${gone.join(", ")}`]),
    ...listed(
      "New",
      has.flatMap(([name, item]) => (had.has(name) ? [] : [item])),
    ),
    ...listed(
      "Changed",
      has.flatMap(([name, item]) => (had.has(name) && had.get(name) !== item ? [item] : [])),
    ),
  ];

  return changes.length === 0 ? [] : [[`# ${now.name}`, ...changes].join("\n")];
};

export const changes = (before: Sections, now: Sections) => {
  const gone = before.filter(({ name }) => !now.some((section) => section.name === name));

  return [
    ...(gone.length === 0 ? [] : [`No longer applies: ${gone.map(({ name }) => name).join(", ")}`]),
    ...now.flatMap((section) => {
      const earlier = before.find(({ name }) => name === section.name);

      return earlier === undefined ? [show(section)] : changesIn(earlier, section);
    }),
  ].join("\n\n");
};
