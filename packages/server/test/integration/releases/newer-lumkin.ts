import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { migrations as controlMigrations } from "#control/migrations/index.ts";
import { dataDirectory } from "#data-directory.ts";
import { migrations } from "#database/migrations/index.ts";
import { databaseIn } from "#database/open.ts";
import { port } from "#listening.ts";
import { migrations as nookMigrations } from "#nooks/migrations/index.ts";

const [, , health] = process.argv;

const withoutScribbles = {
  name: "9999_without_notes",
  statements: ["drop table scribbles", "create table later (id integer primary key) strict"],
};

const Databases = Effect.map(dataDirectory, (data) =>
  Layer.mergeAll(
    databaseIn(data, "control.db", [...controlMigrations, withoutScribbles]),
    ...readdirSync(join(data, "people")).map((id) =>
      databaseIn(join(data, "people", id), "lumkin.db", [...migrations, withoutScribbles]),
    ),
    ...readdirSync(join(data, "nooks")).map((id) =>
      databaseIn(join(data, "nooks", id), "nook.db", [...nookMigrations, withoutScribbles]),
    ),
  ),
).pipe(Layer.unwrap);

const Health = HttpRouter.serve(
  HttpRouter.add("GET", "/health", HttpServerResponse.text("9.9.9")),
).pipe(
  Layer.provide(
    Layer.unwrap(
      Effect.map(port, (port) => NodeHttpServer.layer(createServer, { port, host: "127.0.0.1" })),
    ),
  ),
);

if (health === "unhealthy") {
  process.on("SIGTERM", () => process.kill(process.pid, "SIGKILL"));
}

NodeRuntime.runMain(
  Layer.launch(health === "healthy" ? Health.pipe(Layer.provideMerge(Databases)) : Databases),
);
