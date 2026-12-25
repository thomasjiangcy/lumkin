import type { Device } from "@lumkin/api/login.ts";

import type { Words } from "./en.ts";

type Device = typeof Device.Type;

const browsers: Readonly<Record<Exclude<Device["app"], "lumkin" | "other">, string>> = {
  safari: "Safari",
  chrome: "Chrome",
  edge: "Edge",
  firefox: "Firefox",
};

const systems: Readonly<Record<Exclude<Device["system"], "other">, string>> = {
  mac: "Mac",
  windows: "Windows",
  linux: "Linux",
  chromeos: "ChromeOS",
  iphone: "iPhone",
  ipad: "iPad",
  android: "Android",
};

const appName = (words: Words, app: Device["app"]) =>
  app === "lumkin" ? words.devicesApp : app === "other" ? words.devicesBrowser : browsers[app];

export const deviceName = (words: Words, { app, system }: Device) =>
  system === "other"
    ? appName(words, app)
    : words.devicesOn({ app: appName(words, app), system: systems[system] });
