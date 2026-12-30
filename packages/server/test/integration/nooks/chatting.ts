import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { Effect, Layer } from "effect";

import { localInData } from "../local-workspaces.ts";
import * as LocalFiles from "#files/local.ts";
import { ownerId } from "#people.ts";
import { sendMessage } from "#thread/threads.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { ConnectedToEmulator, startEmulator } from "../emulator.ts";
import { inNewDataDirectory, ServerDatabase } from "../new-database.ts";

const Lumkin = (url: string) =>
  Workers.pipe(
    Layer.provide([ConnectedToEmulator(url), toWorkers]),
    Layer.provideMerge(localInData),
    Layer.provideMerge([inProcess, toListeners]),
    Layer.provideMerge(
      inNewDataDirectory(
        Layer.mergeAll(ServerDatabase, LocalOutputs.layer, LocalFiles.layer),
        "https://lumkin.test",
      ),
    ),
    Layer.provideMerge(NodeFileSystem.layer),
  );

export const calling = (name: string, input: unknown) => ({
  type: "tool_call",
  name,
  arguments: input,
});
export const says = (text: string) => ({ type: "text", text });

export const hearing = (...reply: ReadonlyArray<unknown>) => ({
  id: "hears-from-a-nook",
  match: { textContains: "<nook " },
  reply,
});

export const send = (threadId: string, words: string) =>
  Effect.flatMap(ownerId(), (author) =>
    sendMessage(threadId, author, [{ type: "text", text: words }]),
  );

export const withLumkin = <A, E, R>(
  rules: ReadonlyArray<unknown>,
  test: (url: string) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(rules);

    return yield* test(url).pipe(Effect.provide(Lumkin(url)));
  });
