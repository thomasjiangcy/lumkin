export const builds = [
  { file: "lumkin-macos-arm64", platform: "darwin", arch: "arm64", runsOn: ["Darwin arm64"] },
  { file: "lumkin-linux-x64", platform: "linux", arch: "x64", runsOn: ["Linux x86_64"] },
  {
    file: "lumkin-linux-arm64",
    platform: "linux",
    arch: "arm64",
    runsOn: ["Linux aarch64", "Linux arm64"],
  },
];

export const buildHere = builds.find(
  ({ platform, arch }) => platform === process.platform && arch === process.arch,
);
