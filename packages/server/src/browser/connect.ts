import { load } from "./launch.ts";
import type { Elsewhere } from "./rpcs.ts";

export const connectTo = async ({ runtime, address }: Elsewhere) => {
  const { chromium } = await load(runtime);
  const browser = await chromium.connectOverCDP(address).catch(() => {
    throw new Error("Couldn't connect to the browser");
  });
  const [context] = browser.contexts();

  if (context === undefined) {
    throw new Error("The browser has nowhere to open a page");
  }
  browser.on("disconnected", () => process.exit(1));

  return context;
};
