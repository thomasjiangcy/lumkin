import type { Wanted } from "#downloads.ts";

export const debianVersion = "trixie-20261218";

const builds: Readonly<Record<string, Pick<Wanted, "checksum" | "size"> & { commit: string }>> = {
  "linux-x64": {
    commit: "487d9833dca11a746bb161bf9c7d7277a17c41b3",
    checksum: "95e67d9a68c49a4851abf3fb57c4ce47e2062edebb16dd0a4bd711b40f37a13b",
    size: 29_929_815,
  },
  "linux-arm64": {
    commit: "c6456e3451089a15330de6fa33c75d47fa1ef247",
    checksum: "9ecb652be573c707bd41b8b97f2597c2edd52a5ca421b966f5c8fc8a118ba6ed",
    size: 30_284_291,
  },
};

const build = builds[`${process.platform}-${process.arch}`];

export const debian: Wanted | undefined =
  build === undefined
    ? undefined
    : {
        url: `https://github.com/debuerreotype/docker-debian-artifacts/raw/${build.commit}/trixie/slim/oci/blobs/rootfs.tar.gz`,
        name: "debian",
        checksum: build.checksum,
        size: build.size,
        packed: "tar.gz",
      };
