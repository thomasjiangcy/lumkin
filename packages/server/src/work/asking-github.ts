import { Effect, Option, Redacted, SubscriptionRef } from "effect";
import { HttpBody, HttpClientRequest } from "effect/http";
import type { SqlClient } from "effect/sql";

import { placeholderFor } from "#credentials/placeholders.ts";
import { answerWith, EgressRules, type Handler } from "#egress/rules.ts";
import { workIn } from "./changes.ts";
import { GitHub, isSame } from "./github.ts";
import { onlyPush } from "./pushed.ts";
import { insideFolder } from "./vms.ts";

const gitHost = "github.com";
const apiHost = "api.github.com";
const gitPath =
  /^\/([^/]+\/[^/]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack|info\/lfs\/.+)$/;

const env = {
  GH_TOKEN: placeholderFor("GH_TOKEN"),
  GIT_TERMINAL_PROMPT: "0",
  GIT_CONFIG_COUNT: "3",
  GIT_CONFIG_KEY_0: "safe.directory",
  GIT_CONFIG_VALUE_0: insideFolder,
  GIT_CONFIG_KEY_1: "user.name",
  GIT_CONFIG_VALUE_1: "Lumkin",
  GIT_CONFIG_KEY_2: "user.email",
  GIT_CONFIG_VALUE_2: "lumkin@lumkin.invalid",
};

type Key = Redacted.Redacted<string>;

const asGit = (key: Key) => HttpClientRequest.basicAuth("x-access-token", Redacted.value(key));

const notNow =
  "Code goes to GitHub only when they press Open pull request. Commit it here and hand it over.";

const handlerFor = Effect.fnUntraced(function* (piece: string) {
  const services = yield* Effect.context<SqlClient.SqlClient>();
  const github = yield* GitHub;
  const repositoryIn = workIn(piece).pipe(
    Effect.map(({ repository }) => repository),
    Effect.orDie,
    Effect.provideContext(services),
  );
  const readKey = (repository: string | null) =>
    repository === null
      ? Effect.succeedNone
      : Effect.catch(github.readKey(repository), () => Effect.succeedNone);

  return ((asked, next) =>
    Effect.gen(function* () {
      const request = HttpClientRequest.removeHeader(asked, "authorization");
      const { hostname, pathname, searchParams } = Option.getOrElse(
        HttpClientRequest.toUrl(request),
        () => new URL(request.url),
      );
      const repository = yield* repositoryIn;

      if (hostname === apiHost) {
        const key = yield* readKey(repository);

        return yield* next(
          Option.isNone(key)
            ? request
            : HttpClientRequest.bearerToken(request, Redacted.value(key.value)),
        );
      }
      const [, name = "", what = ""] = gitPath.exec(pathname) ?? [];
      const sends = what === "git-receive-pack";

      if (sends || (what === "info/refs" && searchParams.get("service") === "git-receive-pack")) {
        const push = github.approved(piece);

        if (push === undefined || !isSame(name, push.repository)) {
          return answerWith(request, 403, notNow);
        }
        if (!sends) {
          return yield* next(asGit(push.key)(request));
        }
        const { body } = request;

        return body._tag !== "Stream" || request.headers["content-encoding"] !== undefined
          ? answerWith(request, 403, notNow)
          : yield* next(
              request.pipe(
                HttpClientRequest.setBody(
                  HttpBody.stream(
                    onlyPush(push)(body.stream),
                    body.contentType,
                    body.contentLength,
                  ),
                ),
                asGit(push.key),
              ),
            );
      }
      const key =
        what !== "" && isSame(name, repository ?? "") ? yield* readKey(repository) : Option.none();

      return yield* next(Option.isNone(key) ? request : asGit(key.value)(request));
    })) satisfies Handler;
});

export const askGitHub = Effect.fn("work.askGitHub")(function* (piece: string, folder: string) {
  const { rules } = yield* GitHub;
  const current = (yield* EgressRules)(folder);
  const rule = rules.get(piece) ?? {
    hosts: [gitHost, apiHost],
    handlers: [yield* handlerFor(piece)],
    env,
  };

  rules.set(piece, rule);
  if (!(yield* SubscriptionRef.get(current)).includes(rule)) {
    yield* SubscriptionRef.set(current, [rule]);
  }
});
