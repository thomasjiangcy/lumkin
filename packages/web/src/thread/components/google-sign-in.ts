import type { Html } from "@effect/ui/html";

import { GoogleMark } from "#components/logos.ts";
import { words } from "#words.ts";

export const googleSignInAddress = "/connections/google/start";

export const GoogleSignIn = <M>(h: Html.H<M>, href: string) =>
  h.a
    .class("button", "google-sign-in")
    .attrs({ href, target: "_blank", rel: "noreferrer" })
    .children(GoogleMark(h), words.buttonsSignInWith({ name: words.servicesGoogle }));
