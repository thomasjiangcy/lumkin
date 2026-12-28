import { Console, Effect } from "effect";

import { goBackTo, publishNook } from "#nooks/publishing.ts";
import { publishingIn, startThings, withColumn } from "./publishing-things.ts";
import { things } from "./sample-nook.ts";

const changingForever = Effect.gen(function* () {
  const { id, ownerId, first, call } = yield* startThings;
  const add = Effect.fnUntraced(function* (title: string) {
    yield* call("addItem", { title });
    yield* Console.log(`kept ${title}`);
  });

  yield* add("Before");
  yield* Console.log(`started ${id} ${ownerId}`);
  const second = yield* publishNook(id, ownerId, {
    files: withColumn(things, "place"),
    basedOn: first,
    summary: "Added places",
    threadId: null,
  });

  yield* Console.log("published");
  for (let turn = 0; ; turn += 1) {
    yield* goBackTo(id, ownerId, first, { withData: true });
    yield* add(`Item ${turn}`);
    yield* goBackTo(id, ownerId, second, { withData: false });
  }
});

await Effect.runPromise(
  changingForever.pipe(Effect.provide(publishingIn(process.argv[2] ?? "")), Effect.scoped),
);
