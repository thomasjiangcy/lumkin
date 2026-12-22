import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { Releases } from "#releases/releases.ts";
import { TrustedRoots } from "#releases/signature.ts";
import { replaceWith } from "#releases/update.ts";
import { freePort } from "../../system/lumkin.ts";

const signedBy =
  "https://github.com/thomasjiangcy/lumkin/.github/workflows/trial.yml@refs/heads/trial/update";
const build = "#!/bin/sh\necho 9.9.9\n";
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const signatures = fixture("signatures.json");
const roots = TrustedRoot.fromJSON(fixture("trusted-root.json"));

type Published = {
  readonly file?: string;
  readonly signatures?: unknown;
  readonly signedBy?: string;
  readonly version?: string;
};

const updating = (published: Published = {}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const executable = `${directory}/lumkin`;
    const port = yield* freePort;

    yield* fs.writeFileString(executable, "the old one");
    yield* Layer.build(
      HttpRouter.serve(
        HttpRouter.add(
          "GET",
          "/download/:version/:file",
          Effect.map(HttpRouter.params, ({ file }) =>
            file === "lumkin.sigstore.json"
              ? HttpServerResponse.jsonUnsafe(published.signatures ?? signatures)
              : HttpServerResponse.text(published.file ?? build),
          ),
        ),
        { disableLogger: true },
      ).pipe(Layer.provide(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1" }))),
    );

    const updated = yield* replaceWith(published.version ?? "9.9.9", executable, directory).pipe(
      Effect.provideService(Releases, {
        address: `http://127.0.0.1:${port}`,
        signedBy: () => published.signedBy ?? signedBy,
      }),
      Effect.provideService(TrustedRoots, () => Promise.resolve(roots)),
      Effect.match({ onSuccess: () => "updated", onFailure: ({ message }) => message }),
    );

    return {
      updated,
      executable: yield* fs.readFileString(executable),
      mode: (yield* fs.stat(executable)).mode & 0o777,
      files: yield* fs.readDirectory(directory),
    };
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const untouched = { executable: "the old one", files: ["lumkin"] };

it.live("puts a release in place once its signature, contents and version check out", () =>
  Effect.gen(function* () {
    expect(yield* updating()).toEqual({
      updated: "updated",
      executable: build,
      mode: 0o755,
      files: ["lumkin"],
    });
  }),
);

it.live("leaves the old one alone when the file isn't the one that was signed", () =>
  Effect.gen(function* () {
    expect(yield* updating({ file: `${build}echo and more\n` })).toMatchObject({
      ...untouched,
      updated: expect.stringContaining("isn't the file that was signed"),
    });
  }),
);

it.live("takes a signature only from the workflow and tag it expects", () =>
  Effect.gen(function* () {
    const release = "https://github.com/thomasjiangcy/lumkin/.github/workflows/release.yml";

    expect(yield* updating({ signedBy: `${release}@refs/tags/v9.9.9` })).toMatchObject({
      ...untouched,
      updated: expect.stringContaining("The signature is wrong"),
    });
  }),
);

const Envelope = Schema.Struct({ dsseEnvelope: Schema.Struct({ payload: Schema.String }) });

it.live("refuses a signature that was changed, or that's missing", () =>
  Effect.gen(function* () {
    const { dsseEnvelope } = yield* Schema.decodeUnknownEffect(Envelope)(signatures);
    const payload = Buffer.from(
      Buffer.from(dsseEnvelope.payload, "base64").toString().replaceAll("lumkin-", "Lumkin-"),
    ).toString("base64");
    const changed = Object.assign({}, signatures, { dsseEnvelope: { ...dsseEnvelope, payload } });

    expect(yield* updating({ signatures: changed })).toMatchObject({
      ...untouched,
      updated: expect.stringContaining("The signature is wrong"),
    });
    expect(yield* updating({ signatures: {} })).toMatchObject({
      ...untouched,
      updated: expect.stringContaining("The signature is wrong"),
    });
  }),
);

it.live("leaves the old one alone when the new one doesn't run as the release it should be", () =>
  Effect.gen(function* () {
    expect(yield* updating({ version: "9.9.10" })).toMatchObject({
      ...untouched,
      updated: expect.stringContaining("doesn't run as 9.9.10 here"),
    });
  }),
);
