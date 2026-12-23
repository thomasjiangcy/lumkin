import type { Html } from "@effect/ui/html";
import { ChevronDown } from "lucide";

import { Icon } from "#components/icons.ts";

export const ShowAll = <M>(h: Html.H<M>, unfolded: boolean) =>
  h.button
    .key("show-all")
    .class("show-all", "reach")
    .attrs({ type: "button", "aria-expanded": String(unfolded) })
    .children(unfolded ? "Show less" : "Show all", Icon(h, ChevronDown));
