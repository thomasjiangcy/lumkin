import { expect, it } from "@effect/vitest";

import { deviceFrom } from "./devices.ts";

const webKit = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const blink = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0";

it.each([
  ["Lumkin (iPhone)", "lumkin", "iphone"],
  ["Lumkin (iPad)", "lumkin", "ipad"],
  ["Lumkin (Macintosh) 0.32.0", "lumkin", "mac"],
  [
    `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${webKit} Version/26.0 Safari/605.1.15`,
    "safari",
    "mac",
  ],
  [
    `Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ${webKit} Version/26.0 Mobile/15E148 Safari/604.1`,
    "safari",
    "iphone",
  ],
  [
    `Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ${webKit} CriOS/143.0.0.0 Mobile/15E148 Safari/604.1`,
    "chrome",
    "iphone",
  ],
  [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${blink} Safari/537.36`, "chrome", "windows"],
  [
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${blink} Safari/537.36 Edg/143.0.0.0`,
    "edge",
    "windows",
  ],
  [`Mozilla/5.0 (Linux; Android 10; K) ${blink} Mobile Safari/537.36`, "chrome", "android"],
  [
    `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`,
    "other",
    "android",
  ],
  [`Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${blink} Safari/537.36`, "chrome", "chromeos"],
  ["Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0", "firefox", "linux"],
  ["curl/8.7.1", "other", "other"],
  [undefined, "other", "other"],
])("names the app and system behind %s", (userAgent, app, system) => {
  expect(deviceFrom(userAgent)).toEqual({ app, system });
});
