import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { newPage } from "./browser.ts";
import { run, serve, target } from "./lumkin.ts";

/** The Claude Code the Agent SDK installs for this platform, and which release it is. */
const sdkClaudeCode = () => {
  const sdk = import.meta.resolve("@anthropic-ai/claude-agent-sdk");
  const manifest: { readonly version: string } = JSON.parse(
    readFileSync(join(dirname(new URL(sdk).pathname), "manifest.json"), "utf8"),
  );
  const binary = createRequire(sdk).resolve(
    `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
  );

  return { version: manifest.version, binary };
};

it.live(
  "opens Claude Code's own sign-in in the card, from wherever Lumkin runs",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      // Claude Code's own settings, where it isn't signed in.
      const claude = yield* fs.makeTempDirectoryScoped();

      // A release runs the Claude Code it downloads the first time. It's put where the download
      // goes, so that this doesn't download it every time.
      if (target === "executable") {
        const { version, binary } = sdkClaudeCode();
        const folder = join(directory, "runtime", "claude-code", version);
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.copyFile(binary, join(folder, "claude"));
        yield* fs.chmod(join(folder, "claude"), 0o755);
      }

      const { url } = yield* serve({ LUMKIN_DATA_DIR: directory, CLAUDE_CONFIG_DIR: claude });
      const link = (yield* run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url })).stdout;
      const page = yield* newPage;

      const shown = yield* Effect.promise(async () => {
        await page.goto(link.trim());
        await page.getByRole("button", { name: "Create a passkey" }).click();
        await page.getByRole("button", { name: "Anthropic Claude plan or API key" }).click();
        await page.getByText("Claude Code here isn't signed in").waitFor({ timeout: 30_000 });
        await page.getByRole("button", { name: "Sign in" }).click();
        const terminal = page.locator(".terminal");
        await terminal.getByText("Paste code here").waitFor({ timeout: 30_000 });
        return terminal.innerText();
      });

      // Claude Code's own sign-in, through the terminal Lumkin carries.
      expect(shown).toMatch(/https:\/\/claude\.(ai|com)\//);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);
