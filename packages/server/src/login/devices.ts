import type { Device } from "@lumkin/api/login.ts";

type App = (typeof Device.Type)["app"];
type System = (typeof Device.Type)["system"];

const apps: ReadonlyArray<readonly [RegExp, App]> = [
  [/^Lumkin \(/, "lumkin"],
  [/\b(OPR|OPT|SamsungBrowser)\//, "other"],
  [/\bEdg(A|iOS)?\//, "edge"],
  [/\b(Firefox|FxiOS)\//, "firefox"],
  [/\b(Chrome|CriOS)\//, "chrome"],
  [/\bVersion\/.* Safari\//, "safari"],
];

const systems: ReadonlyArray<readonly [RegExp, System]> = [
  [/\biPhone\b/, "iphone"],
  [/\biPad\b/, "ipad"],
  [/\bAndroid\b/, "android"],
  [/\bCrOS\b/, "chromeos"],
  [/\bMacintosh\b/, "mac"],
  [/\bWindows\b/, "windows"],
  [/\bLinux\b/, "linux"],
];

export const deviceFrom = (userAgent = ""): typeof Device.Type => ({
  app: apps.find(([pattern]) => pattern.test(userAgent))?.[1] ?? "other",
  system: systems.find(([pattern]) => pattern.test(userAgent))?.[1] ?? "other",
});
