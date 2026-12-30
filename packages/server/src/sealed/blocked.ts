import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

const guide = "https://heylumkin.com/setup.md";
const ubuntusRule = "/etc/apparmor.d/lumkin";

const setting = (name: string) =>
  readFile(`/proc/sys/${name}`, "utf8").then(
    (value) => Number(value),
    () => undefined,
  );

const cause = async () => {
  if (
    (await setting("kernel/apparmor_restrict_unprivileged_userns")) === 1 &&
    !existsSync(ubuntusRule)
  ) {
    return "Ubuntu blocks them until someone who can use sudo allows them once";
  }
  if (
    (await setting("user/max_user_namespaces")) === 0 ||
    (await setting("kernel/unprivileged_userns_clone")) === 0
  ) {
    return "user namespaces are turned off";
  }
  if (!existsSync("/dev/net/tun")) {
    return "there's no /dev/net/tun";
  }

  return undefined;
};

export const whyBlocked = async (said: string) => {
  const because = await cause();

  return because === undefined
    ? `This server can't open sandboxes: ${said}`
    : `This server can't open sandboxes, because ${because}. "Let it open sandboxes" in ${guide} says how to fix that.`;
};
