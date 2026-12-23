import { Laptop, Smartphone, Tablet } from "lucide";

import { deviceName } from "@lumkin/api/device-names.ts";
import type { Device } from "@lumkin/api/login.ts";

export const deviceIcon = ({ system }: typeof Device.Type) =>
  system === "iphone" || system === "android" ? Smartphone : system === "ipad" ? Tablet : Laptop;

export const newSignInTitle = (device: typeof Device.Type) => `New sign-in: ${deviceName(device)}`;
