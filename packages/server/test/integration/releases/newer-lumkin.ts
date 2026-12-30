import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Layer, Logger } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { SqlClient } from "effect/sql";

import { migrations as controlMigrations } from "#control/migrations/index.ts";
import { Control } from "#control/control.ts";
import { dataDirectory } from "#data-directory.ts";
import { migrations } from "#database/migrations/index.ts";
import { databaseIn } from "#database/open.ts";
import { port } from "#listening.ts";
import { Member } from "#member/member.ts";
import { migrations as nookMigrations } from "#nooks/migrations/index.ts";
import { rehearseOn } from "#releases/rehearsal.ts";

const [, , health, rehearsed = ""] = process.argv;

const withoutScribbles = {
  name: "9999_without_notes",
  statements: ["drop table scribbles", "create table later (id integer primary key) strict"],
};

const newer = {
  "control.db": [...controlMigrations, withoutScribbles],
  "lumkin.db": [...migrations, withoutScribbles],
  "nook.db": [...nookMigrations, withoutScribbles],
};

const Databases = Effect.map(dataDirectory, (data) => {
  const Shared = Layer.effect(Control, SqlClient.SqlClient).pipe(
    Layer.provide(databaseIn(data, "control.db", newer["control.db"])),
  );
  const People = readdirSync(join(data, "people")).map((id) =>
    databaseIn(join(data, "people", id), "lumkin.db", newer["lumkin.db"]).pipe(
      Layer.provide(Member.layer(id)),
    ),
  );
  const Nooks = readdirSync(join(data, "nooks")).map((id) =>
    databaseIn(join(data, "nooks", id), "nook.db", newer["nook.db"]),
  );

  return Layer.mergeAll(Layer.empty, ...People, ...Nooks).pipe(Layer.provideMerge(Shared));
}).pipe(Layer.unwrap);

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

if (health === "rehearse") {
  rehearseOn(rehearsed, newer).pipe(
    Effect.tapCause((cause) => Effect.logError(cause)),
    Effect.provide(NodeServices.layer),
    Effect.provideService(Logger.LogToStderr, true),
    NodeRuntime.runMain({ disableErrorReporting: true }),
  );
} else {
  NodeRuntime.runMain(
    Layer.launch(health === "healthy" ? Health.pipe(Layer.provideMerge(Databases)) : Databases),
  );
}
