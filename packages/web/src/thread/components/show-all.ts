import type { Html } from "@effect/ui/html";
import { ChevronDown } from "lucide";

import { Icon } from "#components/icons.ts";
import { words } from "#words.ts";

export const ShowAll = <M>(h: Html.H<M>, unfolded: boolean) =>
  h.button
    .key("show-all")
    .class("show-all", "reach")
    .attrs({ type: "button", "aria-expanded": String(unfolded) })
    .children(unfolded ? words.buttonsShowLess : words.buttonsShowAll, Icon(h, ChevronDown));
