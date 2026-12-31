import { randomUUID } from "node:crypto";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { dirname, join, resolve } from "node:path";

import { Effect } from "effect";

import type { Command } from "#programs.ts";

export type Programs = { readonly runsc: string; readonly passt: string; readonly pasta: string };

export type Shared = { readonly folder: string; readonly as: string; readonly writes: boolean };

export type Link = { readonly at: string; readonly to: string };

export type Inside = {
  readonly root: string;
  readonly within: string;
  readonly shared: ReadonlyArray<Shared>;
  readonly links?: ReadonlyArray<Link>;
  readonly temporary?: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
};

const address = "10.77.0.2";
const gateway = "10.77.0.1";
const prefix = "30";
export const caughtAt = "10.77.9.1";

const notPublic = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "168.63.129.16/32",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "224.0.0.0/4",
  "240.0.0.0/4",
];

const thisServer = () =>
  Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map((found) => `${found.address}/32`);

const blockThenRun = [
  "set -e",
  'while [ "$1" != -- ]; do ip route replace unreachable "$1"; shift; done',
  "shift",
  'exec "$@"',
].join("\n");

const quoted = (path: string) => `'${path.replaceAll("'", String.raw`'\''`)}'`;

const catching = (passt: string) =>
  `#!/bin/sh\nexec ${quoted(passt)} "$@" --map-host-loopback ${caughtAt}\n`;

const capabilities = [
  "CAP_CHOWN",
  "CAP_DAC_OVERRIDE",
  "CAP_FOWNER",
  "CAP_FSETID",
  "CAP_KILL",
  "CAP_SETFCAP",
  "CAP_SETGID",
  "CAP_SETUID",
];

const specFor = (
  { root, within, shared, temporary, cwd, env }: Inside,
  { resolver, around }: { readonly resolver: string; readonly around: string },
  command: ReadonlyArray<string>,
) => ({
  ociVersion: "1.0.0",
  hostname: "lumkin",
  process: {
    user: { uid: 0, gid: 0 },
    args: command,
    cwd,
    env: Object.entries(env).map(([name, value]) => `${name}=${value}`),
    capabilities: {
      bounding: capabilities,
      effective: capabilities,
      permitted: capabilities,
    },
  },
  root: { path: root, readonly: false },
  mounts: [
    { destination: "/proc", type: "proc", source: "proc" },
    { destination: "/dev", type: "tmpfs", source: "tmpfs" },
    temporary === undefined
      ? { destination: "/tmp", type: "tmpfs", source: "tmpfs", options: ["mode=1777"] }
      : { destination: "/tmp", type: "bind", source: temporary, options: ["bind", "rw"] },
    {
      destination: "/etc/resolv.conf",
      type: "bind",
      source: resolver,
      options: ["bind", "ro"],
    },
    { destination: within, type: "bind", source: around, options: ["bind", "ro"] },
    ...shared.map(({ folder, as, writes }) => ({
      destination: resolve(within, as),
      type: "bind",
      source: folder,
      options: ["bind", writes ? "rw" : "ro"],
    })),
  ],
  linux: {
    namespaces: ["pid", "ipc", "uts", "mount", "network"].map((type) => ({ type })),
  },
});

export const sealed = Effect.fn("sealed.prepare")(function* (
  { runsc, passt, pasta }: Programs,
  running: string,
  inside: Inside,
  command: Command,
) {
  const id = randomUUID();
  const folder = join(running, id);
  const resolver = join(folder, "resolv.conf");
  const changes = join(folder, "changes");
  const around = join(folder, "around");
  const passtCatching = join(folder, "passt");

  yield* Effect.acquireRelease(
    Effect.promise(async () => {
      await mkdir(changes, { recursive: true, mode: 0o700 });
      await mkdir(around);
      for (const { at, to } of inside.links ?? []) {
        await mkdir(dirname(join(around, at)), { recursive: true });
        await symlink(to, join(around, at));
      }
      await writeFile(passtCatching, catching(passt), { mode: 0o700 });
      await writeFile(resolver, `nameserver ${gateway}\n`);
      await writeFile(
        join(folder, "config.json"),
        JSON.stringify(specFor(inside, { resolver, around }, command)),
      );
    }),
    () => Effect.promise(() => rm(folder, { recursive: true, force: true })),
  );

  return [
    pasta,
    "--quiet",
    "--ipv4-only",
    "--config-net",
    "--address",
    address,
    "--netmask",
    prefix,
    "--gateway",
    gateway,
    "--no-map-gw",
    "--dns-forward",
    gateway,
    ...["--tcp-ports", "--udp-ports", "--tcp-ns", "--udp-ns"].flatMap((ports) => [ports, "none"]),
    "--",
    "/bin/sh",
    "-c",
    blockThenRun,
    "sh",
    ...notPublic,
    ...thisServer(),
    "--",
    runsc,
    "--rootless",
    "--ignore-cgroups",
    "--directfs=false",
    "--network=sandbox",
    `--passt-binary=${passtCatching}`,
    `--overlay2=root:dir=${changes}`,
    `--root=${join(folder, "state")}`,
    "run",
    "-bundle",
    folder,
    id,
  ] satisfies Command;
});
