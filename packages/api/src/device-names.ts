import type { Device } from "./login.ts";

const apps: Record<(typeof Device.Type)["app"], string> = {
  lumkin: "Lumkin app",
  safari: "Safari",
  chrome: "Chrome",
  edge: "Edge",
  firefox: "Firefox",
  other: "Browser",
};

const systems: Record<(typeof Device.Type)["system"], string | null> = {
  mac: "Mac",
  windows: "Windows",
  linux: "Linux",
  chromeos: "ChromeOS",
  iphone: "iPhone",
  ipad: "iPad",
  android: "Android",
  other: null,
};

export const deviceName = ({ app, system }: typeof Device.Type) =>
  systems[system] === null ? apps[app] : `${apps[app]} on ${systems[system]}`;
