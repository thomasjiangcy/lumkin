import { find } from "./find.ts";
import { jump, moveFlame, onThirdPoke, shutEyes } from "./flame.ts";
import { play, say } from "./stage.ts";

const dark = matchMedia("(prefers-color-scheme: dark)");
const copied = find("#copied", HTMLElement);

let uncopy: number | undefined;
let drawnAt = performance.now();

const frame = (now: number) => {
  const seconds = Math.min(0.032, Math.max(0, now - drawnAt) / 1000);
  drawnAt = now;
  play(now);
  moveFlame(now, seconds);
  requestAnimationFrame(frame);
};

const switchTheme = () => {
  const { dataset } = document.documentElement;
  const isDark = dataset["theme"] ? dataset["theme"] === "dark" : dark.matches;
  const theme = isDark ? "light" : "dark";

  dataset["theme"] = theme;
  localStorage.setItem("theme", theme);
  shutEyes(240);
};

const copyMessage = async (copy: HTMLButtonElement) => {
  const message = find(".message", HTMLElement, copy);

  try {
    await navigator.clipboard.writeText(message.innerText.trim().replace(/\s+/g, " "));
  } catch {
    getSelection()?.selectAllChildren(message);
    return;
  }

  copy.classList.add("done");
  copied.textContent = "Copied";
  jump();
  say("See you at home.", 2200);
  clearTimeout(uncopy);
  uncopy = window.setTimeout(() => {
    copy.classList.remove("done");
    copied.textContent = "";
  }, 2200);
};

onThirdPoke(() => say("I’m busy keeping an eye on things.", 2200));
find("#theme", HTMLButtonElement).addEventListener("click", switchTheme);
for (const copy of document.querySelectorAll<HTMLButtonElement>(".copy")) {
  copy.addEventListener("click", () => void copyMessage(copy));
}
requestAnimationFrame(frame);
