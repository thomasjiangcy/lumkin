import { execFileSync } from "node:child_process";
import { join } from "node:path";

const packages = join(import.meta.dirname, "../../packages");

export default function buildPages() {
  for (const pages of ["web", "site"]) {
    execFileSync(
      process.execPath,
      ["node_modules/vite/bin/vite.js", "build", "--logLevel", "warn"],
      { cwd: join(packages, pages), stdio: "inherit" },
    );
  }
  execFileSync(process.execPath, [join(packages, "nook/build.ts")], { stdio: "inherit" });
}
