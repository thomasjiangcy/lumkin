import { join } from "node:path";

import type { Wanted } from "#downloads.ts";

export const gvisorVersion = "20261230.0";

const builds: Readonly<Record<string, Pick<Wanted, "checksum" | "size"> & { arch: string }>> = {
  "linux-x64": {
    arch: "x86_64",
    checksum: "afd4244610f1979c2b9c00347bb7cab34cb26989e984bff946dc082aa106375f",
    size: 65_951_173,
  },
  "linux-arm64": {
    arch: "aarch64",
    checksum: "ea2a7ab95b9b04c5d293387c75b7d9bf0f7993060dd550df52119679f09789c6",
    size: 61_320_610,
  },
};

const helpers = [
  "gvisor-proc-umounter",
  "gvisor-sentry-prewarmer",
  "gvisor_sentry",
  "runsc-fd-parking",
  "runsc-netgofer",
];

const build = builds[`${process.platform}-${process.arch}`];

export const gvisor: Wanted | undefined =
  build === undefined
    ? undefined
    : {
        url: `https://github.com/gvisor/gvisor/releases/download/release-${gvisorVersion}/gvisor-${build.arch}.tar.zstd`,
        name: "gvisor",
        checksum: build.checksum,
        size: build.size,
        packed: "tar.zstd",
        parts: ["runsc", ...helpers.map((name) => `gvisor-bin/${name}`)],
      };

export const runscIn = (folder: string) => join(folder, "gvisor", "runsc");
