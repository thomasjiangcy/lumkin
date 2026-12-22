export type Jail = {
  readonly file: string;
  readonly args: ReadonlyArray<string>;
  readonly install: string;
  readonly allow: string;
};

const readable = [
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib64",
  "/opt",
  "/etc/alternatives",
  "/etc/group",
  "/etc/ld.so.cache",
  "/etc/localtime",
  "/etc/nsswitch.conf",
  "/etc/passwd",
  "/etc/ssl",
];

const apart =
  "--unshare-all --unshare-user --disable-userns --cap-drop ALL --die-with-parent --new-session";
const system = "--proc /proc --dev /dev --tmpfs /tmp";

const bubblewrap = (folder: string): Jail => ({
  file: "bwrap",
  install: "Install bubblewrap, such as with: sudo apt install bubblewrap",
  allow:
    "Linux may be blocking bubblewrap. On Ubuntu, allow it with: sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0.",
  args: [
    ...apart.split(" "),
    ...readable.flatMap((path) => ["--ro-bind-try", path, path]),
    ...system.split(" "),
    "--bind",
    folder,
    folder,
    "--chdir",
    folder,
  ],
});

const seatbeltReadable = [
  "/usr",
  "/bin",
  "/sbin",
  "/System",
  "/Library",
  "/opt",
  "/private/etc",
  "/private/var/db",
  "/private/var/select",
  "/Applications/Xcode.app",
];

const subpaths = (paths: ReadonlyArray<string>) =>
  paths.map((path) => `(subpath ${JSON.stringify(path)})`).join(" ");

const seatbelt = (folder: string, temporary: string): Jail => ({
  file: "/usr/bin/sandbox-exec",
  install: "This Mac has no sandbox-exec.",
  allow: "It can't start inside another sandbox.",
  args: [
    "-p",
    `(version 1)
(deny default)
(import "system.sb")
(allow process-exec process-fork sysctl-read file-read-metadata)
(allow signal (target same-sandbox))
(allow file-read* (literal "/") ${subpaths(seatbeltReadable)})
(allow file-read* file-write* ${subpaths([folder, temporary])})
(allow file-write-data (literal "/dev/null"))
(deny network*)`,
  ],
});

export const jailFor = (platform: NodeJS.Platform, folder: string, temporary: string) =>
  platform === "linux"
    ? bubblewrap(folder)
    : platform === "darwin"
      ? seatbelt(folder, temporary)
      : undefined;
