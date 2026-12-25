import { Laptop, Smartphone, Tablet } from "lucide";

import type { Device } from "@lumkin/api/login.ts";
import { deviceName } from "@lumkin/words/devices.ts";
import { words } from "#words.ts";

export const deviceIcon = ({ system }: typeof Device.Type) =>
  system === "iphone" || system === "android" ? Smartphone : system === "ipad" ? Tablet : Laptop;

export const newSignInTitle = (device: typeof Device.Type) =>
  words.newSignInTitle({ device: deviceName(words, device) });
