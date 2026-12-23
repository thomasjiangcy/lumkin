import { downloader } from "#downloads.ts";

export interface Release {
  readonly version: string;
  readonly platform: string;
  readonly checksum: string;
  readonly size: number;
}

declare const LUMKIN_CLAUDE_CODE: Release | undefined;

export const release: Release | undefined =
  typeof LUMKIN_CLAUDE_CODE === "object" ? LUMKIN_CLAUDE_CODE : undefined;

export const anthropic = "https://downloads.claude.ai/claude-code-releases";

export const claudeCodeDownloader = (
  { version, platform, checksum, size }: Release,
  directory: string,
  from: string = anthropic,
) =>
  downloader(
    "Claude Code",
    version,
    [
      {
        url: `${from}/${version}/${platform}/claude.zst`,
        name: "claude",
        checksum,
        size,
        packed: "zstd",
      },
    ],
    directory,
  );
