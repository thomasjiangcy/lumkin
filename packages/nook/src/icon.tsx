import { h } from "preact";

export type Shape = readonly [tag: string, attributes: Readonly<Record<string, string>>];
export type Icons = Readonly<Record<string, ReadonlyArray<Shape>>>;

let drawn: Icons = {};

export const setIcons = (icons: Icons) => {
  drawn = icons;
};

export const Icon = ({
  name,
  class: more = "",
  label,
}: {
  name: string;
  class?: string;
  label?: string;
}) => (
  <svg
    class={`icon ${more}`.trim()}
    viewBox="0 0 24 24"
    {...(label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
  >
    {(drawn[name] ?? []).map(([tag, attributes]) => h(tag, attributes))}
  </svg>
);
