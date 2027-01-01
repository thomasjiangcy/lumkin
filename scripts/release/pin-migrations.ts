import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { migrations as control } from "../../packages/server/src/control/migrations/index.ts";
import { migrations as person } from "../../packages/server/src/database/migrations/index.ts";
import { pinned } from "../../packages/server/src/database/released.ts";
import { migrations as nook } from "../../packages/server/src/nooks/migrations/index.ts";
import { migrations as sent } from "../../packages/server/src/whatsapp/sent.ts";

const root = join(import.meta.dirname, "../..");
const file = join(root, "packages/server/src/database/released-migrations.json");
const { version } = JSON.parse(readFileSync(join(root, "whats-new.json"), "utf8"));
const databases = {
  "lumkin.db": Object.fromEntries(pinned(person)),
  "control.db": Object.fromEntries(pinned(control)),
  "nook.db": Object.fromEntries(pinned(nook)),
  "sent.db": Object.fromEntries(pinned(sent)),
};
const now = `${JSON.stringify({ version, databases }, null, 2)}\n`;

if (!process.argv.includes("--check")) {
  writeFileSync(file, now);
} else if (readFileSync(file, "utf8") !== now) {
  process.stderr.write(
    "Not every migration in this release is pinned. Run pnpm release:migrations and merge that first.\n",
  );
  process.exit(1);
}
