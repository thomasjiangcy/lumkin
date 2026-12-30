import { Effect, FileSystem, Option, Schema } from "effect";

import { WhyNotUpdated } from "./request.ts";

const Failure = Schema.fromJsonString(Schema.Struct({ because: WhyNotUpdated }));

const fileFor = (program: string) => `${program}.update-failed.json`;

export const forgetFailure = Effect.fnUntraced(function* (program: string) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.remove(fileFor(program), { force: true });
});

export const noteFailure = Effect.fnUntraced(
  function* (program: string, because: WhyNotUpdated) {
    const fs = yield* FileSystem.FileSystem;

    yield* fs.writeFileString(fileFor(program), yield* Schema.encodeEffect(Failure)({ because }));
  },
  Effect.catch(({ message }) => Effect.logWarning(`Couldn't note why it failed: ${message}`)),
);

export const whyFailed = Effect.fn("releases.whyFailed")(
  function* (program: string) {
    const fs = yield* FileSystem.FileSystem;
    const { because } = yield* Schema.decodeEffect(Failure)(
      yield* fs.readFileString(fileFor(program)),
    );

    yield* forgetFailure(program);

    return because;
  },
  Effect.option,
  Effect.map(Option.getOrUndefined),
);
