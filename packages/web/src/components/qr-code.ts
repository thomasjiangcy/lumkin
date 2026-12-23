import type { Html } from "@effect/ui/html";
import { encode } from "uqr";

export const paper = "#f7fafb";
export const ink = "#2f4157";

export const QrCode = <M>(h: Html.H<M>, text: string, label: string) => {
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  const squares = data
    .flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])))
    .join("");

  return h.svg
    .class("qr-code")
    .attrs({
      viewBox: `0 0 ${size} ${size}`,
      role: "img",
      "aria-label": label,
      "shape-rendering": "crispEdges",
    })
    .children(
      h.path.attrs({ d: `M0 0h${size}v${size}h-${size}z`, fill: paper }),
      h.path.attrs({ d: squares, fill: ink }),
    );
};
