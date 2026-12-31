import { type Colours, flameStyle } from "@lumkin/api/appearance.ts";

const names = ["--flame", "--flame-heart", "--flame-eye", "--flame-tint"] as const;

export const followColours = (colours: Colours | null) => {
  const { style } = document.documentElement;
  const chosen = colours === null ? null : flameStyle(colours);

  for (const name of names) {
    if (chosen === null) {
      style.removeProperty(name);
    } else {
      style.setProperty(name, chosen[name]);
    }
  }
};
