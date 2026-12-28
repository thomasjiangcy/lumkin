import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { ToolRun } from "#nooks/tool-program.ts";
import { run, target } from "./lumkin.ts";

it.live("brings the tools it checks a nook's code with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const file = join(directory, "page.tsx");
    const using = (tool: ToolRun["tool"], args: ReadonlyArray<string>) =>
      run(["nook-tool", JSON.stringify({ directory, tool, args } satisfies ToolRun)], {});

    writeFileSync(file, "debugger ;\nexport {}\n");
    expect((yield* using("oxlint", ["-f", "json", file])).stdout).toContain("no-debugger");
    yield* using("oxfmt", [file]);
    expect(yield* fs.readFileString(file)).toBe("debugger;\nexport {};\n");

    if (target === "executable") {
      const [version = ""] = readdirSync(join(directory, "nook-tools"));
      const folder = join(directory, "nook-tools", version);
      const abi = process.platform === "linux" ? "-gnu" : "";
      const compiler = `node_modules/@tsrs/${process.platform}-${process.arch}${abi}/tsrs`;

      expect(execFileSync(join(folder, compiler), ["--version"], { encoding: "utf8" })).toMatch(
        /7\./,
      );
      expect(existsSync(join(folder, "types/nook.d.ts"))).toBe(true);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
