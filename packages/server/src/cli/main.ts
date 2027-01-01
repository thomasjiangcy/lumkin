import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Cause, Console, Effect, Exit, Logger, Runtime } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { licenses } from "#licenses.ts";
import { version } from "#version.ts";

const serve = Command.make("serve", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("./serve.ts")),
    ({ serve }) => serve,
  ),
).pipe(Command.withDescription("Runs the server until it is stopped."));

const init = Command.make("init", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("./init.ts")),
    ({ init }) => init,
  ),
).pipe(Command.withDescription("Prints a one-time link to set up Lumkin's owner."));

const passkey = Command.make(
  "passkey",
  {
    name: Argument.String("name").pipe(
      Argument.withDescription("Whose it is, when it isn't Lumkin's owner"),
      Argument.optional,
    ),
  },
  ({ name }) =>
    Effect.flatMap(
      Effect.promise(() => import("./passkey.ts")),
      ({ passkey }) => passkey(name),
    ),
).pipe(
  Command.withDescription(
    "Prints a one-time link to sign in with a new passkey, if yours is lost.",
  ),
);

const join = Command.make(
  "join",
  {
    address: Argument.String("address").pipe(
      Argument.withDescription("Lumkin's address, such as https://lumkin.example.com"),
    ),
    code: Argument.String("code").pipe(
      Argument.withDescription("The one-time code Lumkin gave you"),
    ),
  },
  ({ address, code }) =>
    Effect.flatMap(
      Effect.promise(() => import("#machines/node.ts")),
      ({ joinWith }) => joinWith(address, code),
    ),
).pipe(Command.withDescription("Adds this machine to a Lumkin."));

const install = Command.make("install", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#machines/service.ts")),
    ({ install }) => install,
  ),
).pipe(Command.withDescription("Keeps this machine connected in the background."));

const uninstall = Command.make("uninstall", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#machines/service.ts")),
    ({ uninstall }) => uninstall,
  ),
).pipe(Command.withDescription("Stops connecting this machine in the background."));

const node = Command.make("node", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#machines/node.ts")),
    ({ node }) => node,
  ),
).pipe(
  Command.withDescription("Connects this machine to the Lumkin it joined, while this runs."),
  Command.withSubcommands([join, install, uninstall]),
);

const update = Command.make("update", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("./update.ts")),
    ({ update }) => update,
  ),
).pipe(
  Command.withDescription("Moves Lumkin to the newest release, and back if that doesn't start."),
);

const check = Command.make("check", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#environment/checking.ts")),
    ({ check }) => check,
  ),
).pipe(Command.withDescription("Checks that this server can open the sandboxes commands run in."));

const restore = Command.make(
  "restore",
  {
    stopped: Flag.Boolean("stopped").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Says the old server has stopped, so it isn't asked"),
    ),
  },
  ({ stopped }) =>
    Effect.flatMap(
      Effect.promise(() => import("./restore.ts")),
      ({ restore }) => restore(stopped),
    ),
).pipe(Command.withDescription("Brings everything back from a backup, with your recovery code."));

const rehearse = Command.make(
  "rehearse",
  { data: Argument.String("data").pipe(Argument.withDescription("The folder Lumkin keeps")) },
  ({ data }) =>
    Effect.flatMap(
      Effect.promise(() => import("./rehearse.ts")),
      ({ rehearse }) => rehearse(data),
    ),
).pipe(
  Command.withDescription(
    "Tries this release on a copy of the data before an update. Not for running yourself.",
  ),
);

const query = Command.make("query", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#query/process.ts")),
    ({ answerFromStdin }) => answerFromStdin,
  ),
).pipe(
  Command.withDescription("Answers one of the server's own questions. Not for running yourself."),
);

const transcribe = Command.make("transcribe", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#transcription/local/program.ts")),
    ({ answer }) => answer,
  ),
).pipe(Command.withDescription("Transcribes for the server. Not for running yourself."));

const embed = Command.make("embed", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#embedding/program.ts")),
    ({ answer }) => answer,
  ),
).pipe(Command.withDescription("Embeds text for the server. Not for running yourself."));

const nook = Command.make("nook", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#nooks/program.ts")),
    ({ answer }) => answer,
  ),
).pipe(
  Command.withDescription("Runs a nook's functions for the server. Not for running yourself."),
);

const nookLook = Command.make("nook-look", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#nooks/looking-program.ts")),
    ({ answer }) => answer,
  ),
).pipe(Command.withDescription("Looks at a nook's page for the server. Not for running yourself."));

const browser = Command.make("browser", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#browser/program.ts")),
    ({ answer }) => answer,
  ),
).pipe(Command.withDescription("Opens web pages for the server. Not for running yourself."));

const watch = Command.make("watch", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#video/program.ts")),
    ({ answer }) => answer,
  ),
).pipe(
  Command.withDescription("Takes pictures of a video for the server. Not for running yourself."),
);

const shrink = Command.make("shrink", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#pictures/program.ts")),
    ({ answer }) => answer,
  ),
).pipe(Command.withDescription("Shrinks pictures for the server. Not for running yourself."));

const dress = Command.make("dress", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#appearance/dressing-program.ts")),
    ({ answer }) => answer,
  ),
).pipe(
  Command.withDescription("Draws what Lumkin wears for the server. Not for running yourself."),
);

const workspace = Command.make("workspace", { folder: Argument.String("folder") }, ({ folder }) =>
  Effect.flatMap(
    Effect.promise(() => import("#environment/program.ts")),
    ({ answer }) => answer(folder),
  ),
).pipe(
  Command.withDescription("Works in a sandbox's folder for the server. Not for running yourself."),
);

const listen = Command.make("listen", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("#sealed/listening-program.ts")),
    ({ listen }) => listen,
  ),
).pipe(
  Command.withDescription(
    "Listens in a sandbox's network for the server. Not for running yourself.",
  ),
);

const nookTool = Command.make("nook-tool", { run: Argument.String("run") }, ({ run }) =>
  Effect.promise(async () => {
    const { runToolHere } = await import("#nooks/tool-program.ts");

    await runToolHere(run);
  }),
).pipe(Command.withDescription("Checks a nook's code for the server. Not for running yourself."));

const printVersion = Command.make("version", {}, () => Console.log(version)).pipe(
  Command.withDescription("Prints which release this is."),
);

const printLicenses = Command.make("licenses", {}, () => Console.log(licenses())).pipe(
  Command.withDescription("Prints the licenses of everything Lumkin includes."),
);

const cli = Command.make("lumkin").pipe(
  Command.withSubcommands([
    serve,
    init,
    passkey,
    check,
    update,
    restore,
    node,
    rehearse,
    query,
    transcribe,
    embed,
    nook,
    nookLook,
    browser,
    watch,
    shrink,
    dress,
    workspace,
    listen,
    nookTool,
    printVersion,
    printLicenses,
  ]),
);

const teardown: Runtime.Teardown = (exit, onExit) =>
  Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
    ? Runtime.defaultTeardown(exit, onExit)
    : onExit(0);

Command.run(cli, { version }).pipe(
  Effect.tapCause((cause) =>
    Cause.hasInterruptsOnly(cause) || !Runtime.getErrorReported(Cause.squash(cause))
      ? Effect.void
      : Effect.logError(cause),
  ),
  Effect.provide(NodeServices.layer),
  Effect.provideService(Logger.LogToStderr, true),
  NodeRuntime.runMain({ teardown, disableErrorReporting: true }),
);
