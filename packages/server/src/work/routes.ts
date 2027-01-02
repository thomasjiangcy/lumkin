import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { Id } from "@lumkin/api/ids.ts";
import { plainPage } from "#connections/plain-page.ts";
import { publicUrl } from "#login/public-url.ts";
import { Updates } from "#updates.ts";
import { record, workIn } from "./changes.ts";
import { GitHub } from "./github.ts";
import { isPiece, say, waitingForGitHub } from "./pieces.ts";

const asked = Effect.map(
  HttpServerRequest.HttpServerRequest,
  ({ url }) => new URL(url, "http://lumkin").searchParams,
);

const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

const goingToGitHub = (url: string, manifest: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GitHub</title>
<form method="post" action="${escaped(url)}">
<input type="hidden" name="manifest" value="${escaped(manifest)}">
<noscript><button>Go on to GitHub</button></noscript>
</form>
<script>document.forms[0].submit()</script>
`;

const start = Effect.gen(function* () {
  const piece = (yield* asked).get("piece");

  if (!Schema.is(Id)(piece) || !(yield* isPiece(piece))) {
    return plainPage("This piece of work isn't here.", 404);
  }
  const { missing } = yield* workIn(piece);

  if (missing === null) {
    return HttpServerResponse.redirect(`/build/${piece}`);
  }
  const { connect } = yield* GitHub;
  const going = yield* connect(piece, missing, (yield* publicUrl).origin);

  return going.go === "install"
    ? HttpServerResponse.redirect(going.url)
    : HttpServerResponse.text(goingToGitHub(going.url, going.manifest), {
        contentType: "text/html; charset=utf-8",
        headers: { "cache-control": "no-store" },
      });
}).pipe(Effect.orDie);

const made = Effect.gen(function* () {
  const params = yield* asked;
  const github = yield* GitHub;

  return yield* github.made(params.get("code") ?? "", params.get("state")).pipe(
    Effect.map((url) => HttpServerResponse.redirect(url)),
    Effect.catchTag("GitHubFailed", ({ message }) => Effect.succeed(plainPage(message, 400))),
  );
}).pipe(Effect.orDie);

const installed = Effect.gen(function* () {
  const { waitingFor, canUse } = yield* GitHub;
  const { send } = yield* Updates;
  const piece = yield* waitingFor((yield* asked).get("state"));

  yield* Effect.forEach(
    yield* waitingForGitHub,
    ({ id, repository }) =>
      Effect.gen(function* () {
        if (yield* Effect.orElseSucceed(canUse(repository), () => false)) {
          yield* record(id, [{ kind: "uses-repository", data: { repository } }]);
          yield* say(id, `I connected GitHub, with ${repository}.`);
        }
      }),
    { discard: true },
  );
  yield* send({ type: "connections-changed" });
  return HttpServerResponse.redirect(piece === null ? "/build" : `/build/${piece}`);
}).pipe(Effect.orDie);

export const WorkRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/work/github/start", start),
  HttpRouter.add("GET", "/work/github/made", made),
  HttpRouter.add("GET", "/work/github/installed", installed),
);
