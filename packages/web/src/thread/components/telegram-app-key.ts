import { ArrowUpRight } from "lucide";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Icon } from "#components/icons.ts";
import { KeyFields } from "./ask.ts";
import { words } from "#words.ts";

export const AppKey = Schema.Struct({ id: Schema.Int, hash: Schema.String });

type Typed = { readonly appId: string; readonly appHash: string };

export const halfTyped = ({ appId, appHash }: Typed) =>
  (appId.trim() === "") !== (appHash.trim() === "");

export const notTyped = ({ appId, appHash }: Typed) => appId.trim() === "" && appHash.trim() === "";

export const appKeyFrom = ({ appId, appHash }: Typed): typeof AppKey.Type | null => {
  const id = appId.trim();
  const hash = appHash.trim();

  return /^[1-9]\d{0,9}$/.test(id) && Number(id) < 2 ** 31 && /^[\da-f]{32}$/i.test(hash)
    ? { id: Number(id), hash }
    : null;
};

export const AppKeySteps = <M>(
  h: Html.H<M>,
  options: Typed & {
    readonly updatedId: (text: string) => M;
    readonly updatedHash: (text: string) => M;
    readonly disabled: boolean;
    readonly flag: string | null;
  },
) =>
  h.ol.class("steps").children(
    h.li.children(
      h.a
        .class("button", "ask-open")
        .attrs({ href: "https://my.telegram.org/apps", target: "_blank", rel: "noreferrer" })
        .children(
          words.buttonsOpen({ name: "my.telegram.org" }),
          Icon(h, ArrowUpRight).class("external"),
        ),
      h.p.class("ask-note").children(words.telegramCardGetKey),
    ),
    h.li.children(
      h.p.class("ask-note").children(words.telegramCardPasteKey),
      KeyFields(h, {
        fields: [
          { name: "App api_id", value: options.appId, update: options.updatedId },
          { name: "App api_hash", value: options.appHash, update: options.updatedHash },
        ],
        disabled: options.disabled,
        flag: options.flag,
      }),
    ),
  );
