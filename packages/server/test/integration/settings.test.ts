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

it("lists the settings to the model under their namespaces", () => {
  expect(changeSetting.description).toBe(
    "Changes one of the owner's settings, when they ask. The settings:\nui: What the owner's pages show. Changing these changes nothing you do.\n- ui.show_steps: true or false. Whether the owner's page shows the steps you take for each answer: your thoughts, tool calls and what you said between them. When false, it shows only what you're doing while you work, then your answer.\n\nmodel: The model you think with.\n- model.provider: claude_plan, chatgpt_plan, anthropic_api or openai_api, once the owner has connected it. Which of the owner's connected providers you think with, in every thread. Changing it shows the owner a card to confirm the switch, which tells them what it costs, and waits for their answer.\n- model.name: a model's name, as the provider calls it, or empty for the one it was connected with. Which of the current provider's models you think with, in every thread. Changing it shows the owner a card to confirm the switch, which tells them what it costs, and waits for their answer.\n- model.reasoning_effort: low, medium, high, xhigh or max, or empty for as the model sees fit. How hard you think before answering, in every thread. Not every model takes every level. It's set back to empty when the model changes.",
  );
});

it.live("keeps the owner's settings, changed when they ask Lumkin, and tells the pages", () =>
  Effect.gen(function* () {
    const { listen } = yield* Updates;
    const updates = yield* listen("session");
    const heard = yield* Stream.runHead(updates).pipe(Effect.forkScoped);

    expect(yield* settings).toEqual({
      "ui.show_steps": false,
      "model.provider": "",
      "model.name": "",
      "model.reasoning_effort": "",
    });

    expect(
      yield* changeSetting.run(
        { key: "ui.show_steps", value: true },
        { threadId: 1, callId: "call" },
      ),
    ).toEqual([{ type: "text", text: "ui.show_steps is now true." }]);
    expect(yield* settings).toEqual({
      "ui.show_steps": true,
      "model.provider": "",
      "model.name": "",
      "model.reasoning_effort": "",
    });
    expect(yield* Fiber.join(heard)).toMatchObject({ value: { type: "settings-changed" } });

    expect(
      yield* changeSetting.run(
        { key: "ui.show_steps", value: "false" },
        { threadId: 1, callId: "c" },
      ),
    ).toEqual([{ type: "text", text: "ui.show_steps is now false." }]);
    expect(yield* settings).toEqual({
      "ui.show_steps": false,
      "model.provider": "",
      "model.name": "",
      "model.reasoning_effort": "",
    });
    expect(yield* refused("ui.show_steps", "yes")).toBe(
      'ui.show_steps takes true or false, not "yes".',
    );
    expect(yield* refused("fontSize", 14)).toBe("There's no setting called fontSize.");
    expect(yield* refused("model.name", "gpt-5.4-mini")).toBe("No model is connected.");
    expect(yield* refused("model.reasoning_effort", "huge")).toBe(
      'model.reasoning_effort takes low, medium, high, xhigh or max, or empty for as the model sees fit, not "huge".',
    );
    expect(yield* refused("model.provider", "chatgpt_plan")).toBe(
      "The owner hasn't connected their ChatGPT plan, so ask them to with the connect tool. Connected: none.",
    );
    expect(yield* settings).toEqual({
      "ui.show_steps": false,
      "model.provider": "",
      "model.name": "",
      "model.reasoning_effort": "",
    });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
