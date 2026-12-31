import { Duration, Effect, Schema } from "effect";

import { run, type RunResult } from "#environment/environment.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const longest = 240;
const usual = 120;

const status = ({ exitCode, timedOut }: RunResult, timeout: Duration.Duration) => {
  if (timedOut) {
    return `[Stopped at its timeout of ${Duration.format(timeout)}.]`;
  }
  if (exitCode === undefined) {
    return "[Ended by a signal, with no exit code.]";
  }
  return `[Exit code ${exitCode}.]`;
};

const format = (result: RunResult, timeout: Duration.Duration) =>
  [
    result.stdout.replace(/\n$/, ""),
    result.stderr === "" ? "" : `[stderr]\n${result.stderr.replace(/\n$/, "")}`,
    status(result, timeout),
    result.truncated ? "[Only the end of the output is kept.]" : "",
  ]
    .filter((part) => part !== "")
    .join("\n");

export const shell = makeTool({
  name: "workspace__shell",
  description:
    "Runs a command with sh in the working folder and returns its output and exit code. Each call starts a new shell, so cd and variables don't carry over. It's for everyday work with files, not for large coding projects. It may run in a sandbox that holds only the working folder, where programs you install are gone after a few minutes without use, so keep what you'll need again in the working folder. When a request needs a key, token or password, get it with credentials__request.",
  parameters: Schema.Struct({
    command: Schema.String,
    timeout: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: longest })).annotate({
        description: `Seconds before the command is stopped. Default ${usual}, most ${longest}.`,
      }),
    ),
  }),
  replay: "unsafe",
  run: ({ command, timeout: seconds }) =>
    Effect.gen(function* () {
      const timeout = Duration.seconds(seconds ?? usual);
      const result = yield* run(command, { timeout }).pipe(
        Effect.mapError(({ message }) => new ToolFailed({ message })),
      );
      const output = format(result, timeout);

      return result.exitCode === 0 ? text(output) : yield* new ToolFailed({ message: output });
    }),
});
