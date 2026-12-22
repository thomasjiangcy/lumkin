import type { Html } from "@effect/ui/html";
import type { IconNode } from "lucide";

const shapes = <M>(h: Html.H<M>) => ({
  circle: h.circle,
  line: h.line,
  path: h.path,
  rect: h.rect,
});

const isShape = (tag: string): tag is "circle" | "line" | "path" | "rect" =>
  tag === "circle" || tag === "line" || tag === "path" || tag === "rect";

export const Icon = <M>(h: Html.H<M>, icon: IconNode) =>
  h.svg
    .class("icon")
    .attrs({ width: "16", height: "16", viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(
      ...icon.flatMap(([tag, attributes]) =>
        isShape(tag)
          ? [
              shapes(h)[tag].attrs(
                Object.fromEntries(
                  Object.entries(attributes).map(([name, value]) => [name, String(value)]),
                ),
              ),
            ]
          : [],
      ),
    );
