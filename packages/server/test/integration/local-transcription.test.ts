import { createHash } from "node:crypto";
import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schedule } from "effect";

import { lumkinWith } from "#cli/serve.ts";
import { Cloudflare } from "#connections/cloudflare.ts";
import { sharedSetting } from "#control/settings.ts";
import { TranscriptionModels } from "#transcription/local/models.ts";
import { LocalTranscription } from "#transcription/local/transcription.ts";
import { inControl, twoPeople, using } from "./home.ts";
import { account, open, startCloudflare } from "./transcribing.ts";

const startModels = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{
        url: string;
        broken: boolean;
        requests: Array<string>;
        finish: () => void;
        close: () => void;
      }>((resolve) => {
        const held = new Set<() => void>();
        const server = createServer((request, response) => {
          const name = request.url?.slice(1) ?? "";
          const file = files[name];

          models.requests.push(name);
          if (file === undefined || models.broken) {
            response.writeHead(503).end();
            return;
          }
          response.writeHead(200, { "content-length": String(file.length) });
          if (name === "detector") {
            response.end(file);
            return;
          }
          response.write(file.slice(0, 10));
          held.add(() => response.end(file.slice(10)));
        });
        const models = {
          url: "",
          broken: false,
          requests: new Array<string>(),
          finish: () => {
            held.forEach((end) => end());
            held.clear();
          },
          close: () => {
            server.closeAllConnections();
            server.close();
          },
        };

        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;

          models.url = `http://127.0.0.1:${port}`;
          resolve(models);
        });
      }),
  ),
  ({ close }) => Effect.sync(close),
);

const files: Readonly<Record<string, string>> = {
  detector: "Finds speech",
  transcriber: "Writes down what is said",
};

const fileAt = (url: string, name: string, size = files[name]?.length ?? 0) => ({
  url: `${url}/${name}`,
  name,
  checksum: createHash("sha256")
    .update(files[name] ?? "")
    .digest("hex"),
  size,
});

const localFrom = (url: string, size?: number) =>
  LocalTranscription.layer.pipe(
    Layer.provideMerge(
      TranscriptionModels.layerFrom({
        detector: fileAt(url, "detector"),
        transcriber: fileAt(url, "transcriber", size),
      }),
    ),
  );

const bodyOf = <E, R>(asked: Effect.Effect<{ readonly text: string }, E, R>) =>
  Effect.map(asked, ({ text }) => JSON.parse(text));

it.live("downloads what transcribes on the server once the operator chooses it", () =>
  Effect.gen(function* () {
    const cloudflare = yield* startCloudflare;
    const models = yield* startModels;
    const size = 36;

    yield* twoPeople(
      ([ana, ben], home) =>
        Effect.gen(function* () {
          const hers = yield* open(home, ana);
          const his = yield* using(home, ben);
          const local = "/connections/transcription/local";
          const provider = inControl(home, sharedSetting("transcription.provider"));
          const status = bodyOf(hers.ask(local));
          const becomes = (wanted: object) =>
            status.pipe(
              Effect.tap((body) => Effect.sync(() => expect(body).toEqual(wanted))),
              Effect.sandbox,
              Effect.retry(Schedule.spaced("20 millis")),
              Effect.timeout("4 seconds"),
            );
          const partway = { _tag: "Downloading", received: 22, total: size };

          expect((yield* his.ask(local)).status).toBe(403);
          expect((yield* his.ask(local, {})).status).toBe(403);
          expect(yield* status).toEqual({ _tag: "Absent" });
          expect(models.requests).toEqual([]);

          expect((yield* hers.says("Listen to audio")).asks).toHaveLength(1);
          expect(yield* bodyOf(hers.ask(local, {}))).toMatchObject({ _tag: "Downloading" });
          yield* becomes(partway);
          expect(yield* bodyOf(hers.ask(local, {}))).toEqual(partway);
          expect(yield* provider).toMatchObject({ _tag: "None" });

          expect((yield* hers.ask(local, {}, hers.cookie, "DELETE")).status).toBe(204);
          yield* becomes({ _tag: "Absent" });
          expect((yield* hers.events).asks).toHaveLength(1);

          models.broken = true;
          yield* hers.ask(local, {});
          yield* becomes({ _tag: "DownloadFailed" });
          expect(yield* provider).toMatchObject({ _tag: "None" });
          models.broken = false;

          yield* hers.ask(local, {});
          yield* becomes(partway);
          models.finish();
          yield* becomes({ _tag: "Ready" });
          yield* hers.answered;
          expect((yield* hers.events).asks).toEqual([]);
          expect(yield* provider).toMatchObject({ value: "local" });

          yield* hers.ask("/connections/cloudflare", account);
          expect(yield* provider).toMatchObject({ value: "cloudflare_workers_ai" });
          const asked = models.requests.length;
          expect(yield* bodyOf(hers.ask(local, {}))).toEqual({ _tag: "Ready" });
          expect(yield* provider).toMatchObject({ value: "local" });
          expect(models.requests).toHaveLength(asked);
        }),
      () =>
        lumkinWith({
          cloudflare: Cloudflare.layerAt(cloudflare.url),
          localTranscription: localFrom(models.url),
        }),
    );
  }).pipe(Effect.scoped),
);

it.live("stops the download when the operator connects Cloudflare instead", () =>
  Effect.gen(function* () {
    const cloudflare = yield* startCloudflare;
    const models = yield* startModels;

    yield* twoPeople(
      ([ana], home) =>
        Effect.gen(function* () {
          const hers = yield* using(home, ana);

          yield* hers.ask("/connections/transcription/local", {});
          expect((yield* hers.ask("/connections/cloudflare", account)).status).toBe(204);
          models.finish();
          expect(yield* bodyOf(hers.ask("/connections/transcription/local"))).toEqual({
            _tag: "Absent",
          });
          expect(yield* inControl(home, sharedSetting("transcription.provider"))).toMatchObject({
            value: "cloudflare_workers_ai",
          });
        }),
      () =>
        lumkinWith({
          cloudflare: Cloudflare.layerAt(cloudflare.url),
          localTranscription: localFrom(models.url),
        }),
    );
  }).pipe(Effect.scoped),
);

it.live("doesn't download what the server has no room for", () =>
  Effect.gen(function* () {
    const models = yield* startModels;

    yield* twoPeople(
      ([ana], home) =>
        Effect.gen(function* () {
          const hers = yield* using(home, ana);

          expect(yield* bodyOf(hers.ask("/connections/transcription/local"))).toEqual({
            _tag: "DoesNotFit",
          });
          expect(yield* bodyOf(hers.ask("/connections/transcription/local", {}))).toEqual({
            _tag: "DoesNotFit",
          });
          expect(models.requests).toEqual([]);
        }),
      () => lumkinWith({ localTranscription: localFrom(models.url, 1e15) }),
    );
  }).pipe(Effect.scoped),
);
