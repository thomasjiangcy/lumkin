# Lumkin

A long-running personal assistant that you host yourself. It has an HTTP API and no UI yet.

## Running it

Lumkin is one executable with nothing else to install. Set where it keeps its data, and start it:

```bash
LUMKIN_DATA_DIR=/srv/lumkin ./lumkin serve
```

It listens on `127.0.0.1:4000`. There is no login yet, so anything that can reach the port can use it. Keep it on `127.0.0.1`, or behind something that checks who is asking.

### Commands

| Command          | What it does                             |
| ---------------- | ---------------------------------------- |
| `lumkin serve`   | Runs the server until it is stopped      |
| `lumkin version` | Prints which release this is             |
| `lumkin --help`  | Lists the commands, and each one's flags |

### Settings

| Setting           | Default                         | What it is                                   |
| ----------------- | ------------------------------- | -------------------------------------------- |
| `LUMKIN_DATA_DIR` | `.lumkin` in the working folder | Where everything Lumkin keeps is stored      |
| `LUMKIN_HOST`     | `127.0.0.1`                     | The address to listen on                     |
| `LUMKIN_PORT`     | `4000`                          | The port to listen on                        |
| `LUMKIN_WORKERS`  | `4`                             | How many conversations are worked on at once |
| `SENTRY_DSN`      | none                            | Where to send traces, logs and metrics       |

Until models and keys can be set up while Lumkin runs, these stand in for that:

| Setting              | What it is                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `LUMKIN_MODEL`       | Required. The provider and model, such as `openai/gpt-5.4-nano`                                                        |
| `OPENAI_API_KEY`     | Required unless `OPENAI_BASE_URL` is set                                                                               |
| `OPENAI_BASE_URL`    | Sends model requests somewhere other than OpenAI, such as a gateway that adds the key itself                           |
| `LUMKIN_ENVIRONMENT` | `local` lets conversations use files and run commands in `workspace` under the data folder, as the user Lumkin runs as |

### Data

Everything is in `LUMKIN_DATA_DIR`:

| Path         | What it holds                                                    |
| ------------ | ---------------------------------------------------------------- |
| `lumkin.db`  | Conversations, their events and messages waiting to be taken     |
| `files/`     | Uploaded files, each kept once under the SHA-256 of its contents |
| `outputs/`   | Tool results too long to give the model whole                    |
| `backups/`   | A copy of the database from before each migration                |
| `workspace/` | Where conversations act, with `LUMKIN_ENVIRONMENT=local`         |

### Checking and stopping it

`GET /health` answers `200 {"status":"ok"}` once the database responds, and `503` when it doesn't.

`SIGTERM` or `SIGINT` stops it, with exit code `0`. A step that is running stops, and another start picks the conversation up again. It exits with `1` when it can't start, such as with a setting it doesn't accept.

### Upgrading

Replace the executable and start it again. A new version applies its database migrations when it starts, after copying the database into `backups/`. An older version refuses to start on a database a newer one has migrated. To go back, restore the copy made before the migration.

## Building it

[mise](https://mise.jdx.dev) installs the Node and pnpm versions this repository uses.

```bash
mise install
pnpm install
pnpm build
```

This makes `dist/lumkin` for the platform you build on. It is the same Node that runs the tests, with Lumkin bundled into it, so dependencies can't include native add-ons.

## Working on it

`pnpm dev` runs the server from source and restarts it on changes, with telemetry kept on this machine. `pnpm check` formats, lints, type checks and tests.

The system tests run Lumkin as a real process, from source by default. To run them against a built executable instead:

```bash
LUMKIN_EXECUTABLE=dist/lumkin pnpm exec vitest run packages/server/test/system
```
