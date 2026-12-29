import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { Context, Data, Deferred, Effect, Layer, Option, Redacted, Schema } from "effect";

import { hasRoomFor } from "#disk.ts";
import { downloader, type Wanted } from "#downloads.ts";
import type { Bucket } from "#files/s3.ts";
import { runProgram } from "#programs.ts";
import { runtime } from "#unpacked.ts";
import { folderInBucket } from "./in-bucket.ts";

export const resticVersion = "0.20.0";

const builds: Readonly<Record<string, Pick<Wanted, "checksum" | "size"> & { name: string }>> = {
  "darwin-arm64": {
    name: "darwin_arm64",
    checksum: "9263cc41641f056b32a09ac133974bed8359d3310d2f42f9e9e46b19760d80bf",
    size: 37_334_402,
  },
  "linux-x64": {
    name: "linux_amd64",
    checksum: "c109579d3a1a4d26094bef5400ac5645fceb1043414c05f51b8fb48272001c72",
    size: 39_133_344,
  },
  "linux-arm64": {
    name: "linux_arm64",
    checksum: "763416877dfa22cd26ac032b9cf45ea3f3363c6dad1070fa97044e4b7cf90e7b",
    size: 35_979_424,
  },
};

export class ResticMissing extends Data.TaggedError("ResticMissing")<{
  readonly why: "no-room" | "not-downloaded" | "no-build";
}> {}

export class ResticFailed extends Data.TaggedError("ResticFailed")<{
  readonly code: number | null;
  readonly message: string;
}> {}

export interface Repository {
  readonly data: string;
  readonly bucket: Bucket;
  readonly password: Redacted.Redacted<string>;
}

const Message = Schema.fromJsonString(
  Schema.Struct({
    message_type: Schema.String,
    item: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Schema.String),
    num_errors: Schema.optionalKey(Schema.Int),
    bytes_restored: Schema.optionalKey(Schema.Int),
  }),
);

export type Message = typeof Message.Type;

const read = Schema.decodeUnknownOption(Message);

const lastWords = 2000;
const longestSilence = "1m";

export const host = "lumkin";
export const alreadyLocked = 11;
export const wrongPassword = 12;

const addressOf = ({ bucket }: Repository) => {
  const { protocol, host, pathname } = new URL(bucket.url);
  const inHost = pathname === "/";
  const server = inHost ? host.slice(bucket.name.length + 1) : host;

  return {
    repository: `s3:${protocol}//${server}/${bucket.name}/${folderInBucket}`,
    lookup: inHost ? "dns" : "path",
  };
};

const behindEverything = (pid: number) =>
  Effect.ignore(
    Effect.tryPromise(async () => {
      setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL);
      if (process.platform === "linux") {
        await writeFile(`/proc/${pid}/oom_score_adj`, "1000");
      }
    }),
  );

const running = (program: string) =>
  Effect.fn("backups.restic")(function* (
    repository: Repository,
    folder: string,
    [command, ...args]: readonly [string, ...ReadonlyArray<string>],
    {
      accepts = [0],
      onStatus = () => {},
    }: {
      readonly accepts?: ReadonlyArray<number>;
      readonly onStatus?: (message: Message) => void;
    } = {},
  ) {
    const { bucket, data, password } = repository;
    const address = addressOf(repository);
    const cache = join(folder, "cache");
    const temporary = join(folder, "temporary");
    const messages: Array<Message> = [];
    const answers: Array<string> = [];
    let said = "";

    yield* Effect.annotateCurrentSpan({ "restic.command": command });
    yield* Effect.promise(async () => {
      await mkdir(cache, { recursive: true, mode: 0o700 });
      await mkdir(temporary, { recursive: true, mode: 0o700 });
    });
    const ended = yield* Deferred.make<number | null>();
    const { child } = yield* runProgram(() => {
      const child = spawn(
        program,
        [
          command,
          ...args,
          "--json",
          `--stuck-request-timeout=${longestSilence}`,
          "--option",
          `s3.bucket-lookup=${address.lookup}`,
          "--option",
          `s3.region=${bucket.region}`,
        ],
        {
          cwd: data,
          stdio: ["ignore", "pipe", "pipe"],
          env: {
            RESTIC_REPOSITORY: address.repository,
            RESTIC_PASSWORD: Redacted.value(password),
            RESTIC_CACHE_DIR: cache,
            AWS_ACCESS_KEY_ID: bucket.keyId,
            AWS_SECRET_ACCESS_KEY: Redacted.value(bucket.key),
            TMPDIR: temporary,
            GOGC: "20",
          },
        },
      );

      for (const input of [child.stdout, child.stderr]) {
        createInterface({ input }).on("line", (line) => {
          const message = Option.getOrUndefined(read(line));

          if (message?.message_type === "status") {
            onStatus(message);
          } else if (message !== undefined) {
            messages.push(message);
          } else if (input === child.stdout) {
            answers.push(line);
          } else {
            said = `${said}\n${line}`.slice(-lastWords);
          }
        });
      }
      child.on("error", ({ message }) => {
        said = message;
        Deferred.doneUnsafe(ended, Effect.succeed(null));
      });
      child.on("close", (code) => Deferred.doneUnsafe(ended, Effect.succeed(code)));

      return child;
    });

    if (child.pid !== undefined) {
      yield* behindEverything(child.pid);
    }
    const code = yield* Deferred.await(ended);

    if (code === null || !accepts.includes(code)) {
      return yield* new ResticFailed({
        code,
        message:
          messages.findLast(({ message_type }) => message_type === "exit_error")?.message ??
          said.trim(),
      });
    }

    return { messages, answer: answers.join("\n") };
  }, Effect.scoped);

export type Run = ReturnType<typeof running>;

export class Restic extends Context.Service<
  Restic,
  { readonly ready: Effect.Effect<Run, ResticMissing> }
>()("lumkin/backups/Restic") {
  static readonly layerAt = (program: string) =>
    Layer.succeed(Restic, { ready: Effect.succeed(running(program)) });

  static readonly layer = Layer.effect(
    Restic,
    Effect.gen(function* () {
      const build = builds[`${process.platform}-${process.arch}`];

      if (build === undefined) {
        return { ready: Effect.fail(new ResticMissing({ why: "no-build" })) };
      }
      const directory = join(yield* runtime, "restic");
      const download = yield* downloader(
        "backup program",
        resticVersion,
        [
          {
            url: `https://github.com/restic/restic/releases/download/v${resticVersion}/restic_${resticVersion}_${build.name}.bz2`,
            name: "restic",
            checksum: build.checksum,
            size: build.size,
            packed: "bz2",
          },
        ],
        directory,
      );

      return {
        ready: Effect.gen(function* () {
          if ((yield* download.state)._tag !== "Ready") {
            yield* Effect.promise(() => mkdir(directory, { recursive: true }));

            if (!(yield* hasRoomFor(directory, build.size))) {
              return yield* new ResticMissing({ why: "no-room" });
            }
          }
          const ended = yield* download.finished("backups");

          return ended._tag === "Ready"
            ? running(join(download.folder, "restic"))
            : yield* new ResticMissing({ why: "not-downloaded" });
        }),
      };
    }),
  );
}
