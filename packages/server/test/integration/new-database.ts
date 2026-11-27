import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { ConfigProvider, Effect, FileSystem, Layer } from "effect";
import type { SqlClient } from "effect/sql";

import { startConversation } from "#conversation/conversations.ts";
import { Database } from "#database/database.ts";

const twoConversations = Layer.effectDiscard(Effect.repeat(startConversation(), { times: 1 }));

/**
 * `layer`, keeping its data in a new temporary folder. Its database starts with two empty
 * conversations, 1 and 2. Its settings are given to what is built on it too.
 */
export const inNewDataDirectory = <A, E, R>(layer: Layer.Layer<A | SqlClient.SqlClient, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    return Layer.provideMerge(twoConversations, layer).pipe(
      // Ahead of the environment, which still gives the rest, such as `PATH` for commands.
      Layer.provideMerge(
        ConfigProvider.layerAdd(
          ConfigProvider.fromUnknown({
            LUMKIN_DATA_DIR: directory,
            LUMKIN_URL: "http://localhost",
          }),
          { asPrimary: true },
        ),
      ),
    );
  }).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

export const NewDatabase = inNewDataDirectory(Database);
