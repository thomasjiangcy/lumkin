# Lumkin

An assistant for you and your family that you host yourself. You talk to it on its own web page, on Telegram or on WhatsApp.

> [!IMPORTANT]
> Lumkin is in active development, and things will break often. Updates keep your data, but commands, settings and the API can change from one release to the next. Set up backups, and don't rely on it for anything you can't afford to lose.

## Running it

The easiest way is to have your agent walk you through it. Paste it this:

```
Help me set up Lumkin: curl https://heylumkin.com/setup.md
```

To do it yourself, start with the executable. Each release has one for Linux on x64 and one for arm64, `lumkin-linux-x64` and `lumkin-linux-arm64`, and usually one for Macs with Apple silicon, `lumkin-macos-arm64`, with their SHA-256 checksums in `SHA256SUMS`. Download yours, check it, and make it executable, here for Linux on x64. It needs `libatomic`, which a fresh server often lacks. On Debian and Ubuntu, `sudo apt-get install libatomic1` adds it.

```bash
sha256sum --check --ignore-missing SHA256SUMS && chmod +x lumkin-linux-x64 && mv lumkin-linux-x64 lumkin
```

The macOS one is signed ad hoc, not by an Apple developer, so macOS won't open it if a browser downloaded it. Download it with `curl -LO`, or clear the browser's mark with `xattr -d com.apple.quarantine lumkin`.

Set where it keeps its data and the address you'll open it at, and start it:

```bash
LUMKIN_DATA_DIR=/srv/lumkin LUMKIN_URL=https://lumkin.example.com ./lumkin serve
```

It listens on `127.0.0.1:4000`. Then, with the same settings, print a link to make your passkey, and open it within 15 minutes:

```bash
LUMKIN_DATA_DIR=/srv/lumkin LUMKIN_URL=https://lumkin.example.com ./lumkin init
```

Whoever opens the link first becomes Lumkin's owner and is signed in, and after that `init` makes no more links. To sign in on another visit, open `/sign-in` and use the passkey. To sign in on a device that doesn't have it, ask Lumkin: a card shows a code to scan there, which makes a passkey for that device. If every passkey is lost, run `lumkin passkey` with the same settings as `init`, or `lumkin passkey NAME` for someone else who uses this Lumkin. Its link makes a new one, and the old ones stay until you remove them in "Where you're signed in".

Everything except `/health`, `/about`, `/privacy`, setting up and signing in needs a browser signed in as the owner. A session lasts 30 days, and `POST /sign-out` ends it. Requests that change things must also come from Lumkin's own pages, which browsers show with the `Origin` header. Serve it over HTTPS at `LUMKIN_URL`, for example behind a proxy, since passkeys and the session cookie need it. Only `http://localhost` works without HTTPS.

### Commands

| Command               | What it does                                                                 |
| --------------------- | ---------------------------------------------------------------------------- |
| `lumkin serve`        | Runs the server until it is stopped                                          |
| `lumkin init`         | Prints a one-time link to set up Lumkin's owner                              |
| `lumkin passkey`      | Prints a one-time link to sign in with a new passkey, if yours is lost       |
| `lumkin update`       | Moves Lumkin to the newest release, and back if that one doesn't start       |
| `lumkin restore`      | Brings everything back from a backup, with your recovery code                |
| `lumkin node`         | Connects this machine to the Lumkin it joined, while this runs               |
| `lumkin node install` | Keeps it connected in the background, and `lumkin node uninstall` stops that |
| `lumkin version`      | Prints which release this is                                                 |
| `lumkin --help`       | Lists the commands, and each one's flags                                     |

Logs go to stderr, so stdout has only what a command prints, such as `init`'s link.

### Settings

| Setting                       | Default                         | What it is                                                                                                                                                                                                                 |
| ----------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LUMKIN_DATA_DIR`             | `.lumkin` in the working folder | Where everything Lumkin keeps is stored                                                                                                                                                                                    |
| `LUMKIN_HOST`                 | `127.0.0.1`                     | The address to listen on                                                                                                                                                                                                   |
| `LUMKIN_PORT`                 | `4000`                          | The port to listen on                                                                                                                                                                                                      |
| `LUMKIN_WORKERS`              | `4`                             | How many threads are worked on at once                                                                                                                                                                                     |
| `LUMKIN_URL`                  | Required                        | The address people open Lumkin at, such as `https://lumkin.example.com`. Passkeys belong to its domain, so it can't change once one is made                                                                                |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | none                            | Where to send traces, logs and metrics, over OTLP/HTTP. The other standard `OTEL_*` settings work too, such as `OTEL_EXPORTER_OTLP_HEADERS` for a key, or `OTEL_METRICS_EXPORTER=none` for a backend that takes no metrics |

### The workspace

Threads work in their person's `workspace` folder, and each group's in a folder of its own.

**On Linux**, commands and files run in a [gVisor](https://gvisor.dev) sandbox, one for each folder. Inside are only that folder, as `/workspace`, a `/tmp` of its own and a small Debian system, so a command can't see other people's files, Lumkin's data or its keys. It can use the internet, but not the server itself or your home network.

- **Setting up:** Lumkin downloads what it needs when it first starts, about 300 MB on disk, and makes the system again every week, which takes as much again for a moment. Until that's done, commands and files say they aren't ready.
- **Opening:** a sandbox opens when it's first used and closes after five minutes without use. Programs installed in it are gone then. The folder stays, and what's in `/tmp` for a week.
- **Memory and disk:** each sandbox can use a quarter of the server's memory, and all of them half. One that uses more, or fills the disk, is stopped. Without systemd there's no limit on memory.
- **Time:** a command is stopped after four minutes at most.

`lumkin check` says whether a server can open sandboxes, and an update tries one first. If it can't, the update stops and nothing changes.

> [!WARNING]
> **On a Mac** there's no sandbox. Commands can open any file and do anything the user Lumkin runs as can, so only use it for one person, on a computer where nothing else matters.

Run Lumkin as a user of its own that can't use `sudo` or Docker. The setup guide does this. A command can still delete everything in its own folder, so ask Lumkin to set up backups. They go to any S3-compatible bucket every five minutes, and `lumkin restore` brings them back.

### Connecting the model

Messages wait until a model is connected. The thread asks for one: sign in with a ChatGPT plan, or give an OpenAI API key. With the owner's session, `POST /connections/openai` also connects anything that answers like OpenAI's API, such as a gateway:

| Field           | Default                     | What it is                                                         |
| --------------- | --------------------------- | ------------------------------------------------------------------ |
| `url`           | `https://api.openai.com/v1` | Where requests go                                                  |
| `key`           | none                        | Sent with each request. A gateway may add its own instead          |
| `model`         | `gpt-6.2-sol`               | Which model answers                                                |
| `contextWindow` | Known for some models       | How many tokens a prompt can have, for a model Lumkin doesn't know |

The one connected last is used, and the other is forgotten. Keys and sign-ins are kept encrypted in the database.

### Data

Everything is in `LUMKIN_DATA_DIR`:

| Path             | What it holds                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `control.db`     | Who has a Lumkin here, with their passkeys and sessions                                     |
| `people/<id>/`   | Everything of one person's                                                                  |
| `whatsapp/`      | The link to Lumkin's WhatsApp number, not encrypted, and what it sent in the last two weeks |
| `backups/`       | A copy of `control.db` from before each migration                                           |
| `runtime/`       | Programs Lumkin downloaded or unpacked for itself, and each sandbox's `/tmp`                |
| `restoring/`     | What `lumkin restore` has brought back so far                                               |
| `bucket-backup/` | What backups keep here between runs, made again if it's gone                                |

A person's folder has:

| Path           | What it holds                                                     |
| -------------- | ----------------------------------------------------------------- |
| `lumkin.db`    | Threads, their events and messages waiting to be taken            |
| `secret.key`   | What the keys and sign-ins kept in `lumkin.db` are encrypted with |
| `files/`       | Uploaded files, each kept once under the SHA-256 of its contents  |
| `outputs/`     | Tool results too long to give the model whole                     |
| `backups/`     | A copy of `lumkin.db` from before each migration                  |
| `workspace/`   | Where threads use files and run commands                          |
| `groups/<id>/` | The same for each group, shared by everyone in it                 |
| `claude-code/` | Their Claude sign-in, and what Claude Code keeps while it answers |

### Checking and stopping it

`GET /health` answers `200 {"status":"ok"}` once the database responds, and `503` when it doesn't.

`SIGTERM` or `SIGINT` stops it, with exit code `0`. A step that is running stops, and another start picks the thread up again. It exits with `1` when it can't start, such as with a setting it doesn't accept.

### Upgrading

`lumkin update` downloads the newest release, checks its signature and puts it in place. When a systemd user service runs Lumkin, it first tries the new release on a copy of the databases it changes, while the old one keeps running. If that fails, or the disk has no room for it, nothing changes. Then it restarts the service, and puts the old version and its data back if the new one doesn't answer `/health` within two minutes, or longer when the copy took long. Otherwise, restart Lumkin yourself afterwards.

When a systemd user service runs it, Lumkin also looks for a new release every minute, and asks the person who runs it whether to update, on the page, in the app and in Telegram. Ask it to stop telling you about new versions to turn that off.

To upgrade by hand, replace the executable and start it again. A new version applies its database migrations when it starts, after copying the database into `backups/`. An older version refuses to start on a database a newer one has migrated. To go back, restore the copy made before the migration.

## Building it

[mise](https://mise.jdx.dev) installs the versions of Node, pnpm and the other tools this repository uses.

```bash
mise install
pnpm install
pnpm build
```

This makes `dist/lumkin` for the platform you build on. It is the same Node that runs the tests, with Lumkin and its pages bundled into it, so dependencies can't include native add-ons.

## Releasing

Add the release to `CHANGELOG.md`, written by [git-cliff](https://git-cliff.org) from the commit titles on `main`, and merge it:

```bash
git cliff --tag v0.1.0 -o CHANGELOG.md
```

In the same commit, change `whats-new.json` to the new version and up to six short lines, in each language, about what people will notice. Every Lumkin shows them when it asks to update.

Then, on a Mac with Apple silicon, check out that commit on `main` and run:

```bash
pnpm release:macos
```

It builds the executable for macOS and runs the system tests against it, builds Lumkin for Mac and has Apple check it, and puts them in a draft release. Then it prints the command that signs the tag, with their checksums in it, and pushes it. The Mac app needs a Developer ID certificate, a `notarytool` profile called `lumkin`, and the key its updates are signed with, all in your keychain. To release without a macOS build, tag it yourself and say so:

```bash
git tag -s v0.1.0 -m v0.1.0 -m "No macOS build" && git push origin v0.1.0
```

The release workflow checks that the tag is signed by a key on the repository owner's GitHub account. It builds the executable on Linux x64 and arm64, checks that it reports the tag as its version, and runs the system tests against it. It takes the macOS one and the Mac app from the draft release, and only if their checksums are the ones in the tag. Without a macOS build, it keeps offering the last release's Mac app. Then it signs them all and publishes the release with their checksums and the tag's part of the changelog. A published release can't be changed, so a mistake needs a new version.

## Working on it

`pnpm dev` runs the server from source and restarts it on changes. It starts [grafana/otel-lgtm](https://github.com/grafana/docker-otel-lgtm) in Docker if it isn't running, and sends logs, traces and metrics there; open http://localhost:3000 to see them. It also rebuilds the pages on changes, so reload to see them. `pnpm check` formats, lints, type checks and tests.

If your browser can't use the local owner's passkey, leave `pnpm dev` running and run `pnpm dev:login` in another terminal. Open the private link in the browser you want to sign in. It works once within two minutes and starts a normal session without changing the passkey. This helper is only for the checkout's default `packages/server/.lumkin` on `http://localhost:4000`. It isn't part of the release executable.

The pages are in `packages/web`, built with [Effect UI](https://ui.effect.website). It isn't on npm yet, so it's installed from a snapshot of one commit. To work on a page in each of its states, without a server, run the workbench and open `/__workbench/`:

```bash
pnpm --filter @lumkin/web workbench
```

Each state is a case in a `*.cases.ts` file next to the page.

The iOS app, for iPhone and iPad, is in `packages/ios`. It needs a Mac with Xcode 27, chosen once with `sudo xcode-select --switch /Applications/Xcode.app`. Open `Lumkin.xcodeproj` to run it. `pnpm check` lints it. This also tests it in a simulator, against a real Lumkin with an empty data folder:

```bash
pnpm --filter @lumkin/ios check
```

`packages/ios/Workbench` is a second app, for the simulator only, with every screen in every state and made-up data. The first command shows it and redraws it whenever a file is saved; add a device, such as `"iPhone Duo"` or `iPad`, to see it there. The second takes a picture of every state in light, dark and large text, and at the sizes of an iPhone Duo and an iPad, and gathers them in one page. Each opens a simulator of its own and leaves it running:

```bash
pnpm --filter @lumkin/ios workbench
pnpm --filter @lumkin/ios pictures
```

The system tests run Lumkin as a real process, from source by default, and use Chromium for its pages. Install it once, and again when `playwright-core` is upgraded:

```bash
pnpm --filter @lumkin/server exec playwright-core install chromium
```

To run the system tests against a built executable instead:

```bash
LUMKIN_EXECUTABLE=dist/lumkin pnpm exec vitest run packages/server/test/system
```
