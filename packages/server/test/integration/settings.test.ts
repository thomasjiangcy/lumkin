import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { HttpClient } from "effect/http";

import * as LocalFiles from "#files/local.ts";
import { Server } from "#server.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { changeSetting as setting } from "#settings.ts";
import { changeSetting } from "#tools/change-setting.ts";
import { toListeners, Updates } from "#updates.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";

const TestServer = SignedInAsOwner.pipe(
  Layer.provideMerge(
    Server.pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(
        Layer.mergeAll(
          inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
          inProcess,
          toListeners,
          toWorkers,
        ),
      ),
    ),
  ),
);

const settings = HttpClient.get("/settings").pipe(Effect.flatMap((response) => response.json));

const refused = (key: string, value: unknown) =>
  setting(key, value).pipe(
    Effect.flip,
    Effect.map((error) => (error._tag === "CantChange" ? error.why : error.message)),
  );

it.live("keeps the owner's settings, changed when they ask Lumkin, and tells the pages", () =>
  Effect.gen(function* () {
    const { listen } = yield* Updates;
    const updates = yield* listen("session");
    const heard = yield* Stream.runHead(updates).pipe(Effect.forkScoped);

    expect(yield* settings).toEqual({ showSteps: false });

    expect(
      yield* changeSetting.run({ key: "showSteps", value: true }, { threadId: 1, callId: "call" }),
    ).toEqual([{ type: "text", text: "showSteps is now true." }]);
    expect(yield* settings).toEqual({ showSteps: true });
    expect(yield* Fiber.join(heard)).toMatchObject({ value: { type: "settings-changed" } });

    expect(
      yield* changeSetting.run({ key: "showSteps", value: "false" }, { threadId: 1, callId: "c" }),
    ).toEqual([{ type: "text", text: "showSteps is now false." }]);
    expect(yield* settings).toEqual({ showSteps: false });
    expect(yield* refused("showSteps", "yes")).toBe('showSteps takes true or false, not "yes".');
    expect(yield* refused("fontSize", 14)).toBe("There's no setting called fontSize.");
    expect(yield* settings).toEqual({ showSteps: false });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
