import { execFileSync } from "node:child_process";
import { join } from "node:path";

const packages = join(import.meta.dirname, "../../packages");
const web = join(packages, "web");

export default function buildPages() {
  execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--logLevel", "warn"], {
    cwd: web,
    stdio: "inherit",
  });
  execFileSync(process.execPath, [join(packages, "nook/build.ts")], { stdio: "inherit" });
}
