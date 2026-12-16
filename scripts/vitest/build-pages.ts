import { execFileSync } from "node:child_process";
import { join } from "node:path";

const web = join(import.meta.dirname, "../../packages/web");

export default function buildPages() {
  execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--logLevel", "warn"], {
    cwd: web,
    stdio: "inherit",
  });
}
