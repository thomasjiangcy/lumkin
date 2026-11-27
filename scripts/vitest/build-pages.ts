// Run from source, the server serves the pages from packages/web's build, so the system tests need
// it built from the current code.
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const web = join(import.meta.dirname, "../../packages/web");

export default function buildPages() {
  execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--logLevel", "warn"], {
    cwd: web,
    stdio: "inherit",
  });
}
