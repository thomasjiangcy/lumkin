import { createPrivateKey, randomBytes, sign } from "node:crypto";

import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  type Scope,
  Semaphore,
} from "effect";
import { HttpClient, HttpClientError, HttpClientRequest, HttpIncomingMessage } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import type { Rule } from "#egress/rules.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";
import type { Push } from "./pushed.ts";

const secretName = "work/github";
const connectingLasts = Duration.toMillis("1 hour");
const mostKept = 10;
const proofLasts = Duration.toSeconds("9 minutes");
const clocksDiffer = Duration.toSeconds("1 minute");
const keyUsedFor = Duration.toMillis("50 minutes");

export const Repository = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/, {
    message: "Write it as owner/name, like octocat/hello-world",
  }),
);

const App = Schema.Struct({
  id: Schema.Int,
  slug: Schema.String,
  account: Schema.String,
  key: Schema.RedactedFromValue(Schema.String),
});
type App = typeof App.Type;
const SavedApps = Schema.fromJsonString(Schema.Array(App));

const Made = Schema.Struct({
  id: Schema.Int,
  slug: Schema.String,
  pem: Schema.String,
  owner: Schema.Struct({ login: Schema.String }),
});
const Installation = Schema.Struct({ id: Schema.Int });
const Token = Schema.Struct({ token: Schema.RedactedFromValue(Schema.String) });
const About = Schema.Struct({ default_branch: Schema.String });
const Owner = Schema.Struct({ type: Schema.String });
const Branch = Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) });
const Opened = Schema.Struct({ number: Schema.Int, html_url: Schema.String });

const mayAll = {
  metadata: "read",
  contents: "write",
  pull_requests: "write",
  issues: "read",
  actions: "read",
  checks: "read",
  statuses: "read",
} as const;

const permissions = {
  read: {
    metadata: "read",
    contents: "read",
    pull_requests: "read",
    issues: "read",
    actions: "read",
    checks: "read",
    statuses: "read",
  },
  push: { metadata: "read", contents: "write" },
  pullRequest: { metadata: "read", contents: "read", pull_requests: "write" },
} as const;

type Purpose = keyof typeof permissions;
type Key = Redacted.Redacted<string>;
type Pending = { readonly piece: string; readonly expiresAt: number };

export type Connecting =
  | { readonly go: "install"; readonly url: string }
  | { readonly go: "make"; readonly url: string; readonly manifest: string };

export type Approved = Push & { readonly repository: string; readonly key: Key };

export type PullRequest = Push & {
  readonly title: string;
  readonly description: string;
};

export class GitHubFailed extends Data.TaggedError("GitHubFailed")<{
  readonly message: string;
}> {}

export const GitHubAddresses = Context.Reference("lumkin/work/GitHubAddresses", {
  defaultValue: () => ({ web: "https://github.com", api: "https://api.github.com" }),
});

export const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

const ownerOf = (repository: string) => repository.split("/")[0] ?? "";

const encoded = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");

const proofOf = ({ id, key }: App, now: number) => {
  const at = Math.floor(now / 1000);
  const claims = `${encoded({ alg: "RS256", typ: "JWT" })}.${encoded({ iss: String(id), iat: at - clocksDiffer, exp: at + proofLasts })}`;
  const signature = sign("sha256", Buffer.from(claims), createPrivateKey(Redacted.value(key)));

  return `${claims}.${signature.toString("base64url")}`;
};

const statusOf = (error: unknown) =>
  HttpClientError.isHttpClientError(error) && error.reason._tag === "StatusCodeError"
    ? error.reason.response.status
    : undefined;

const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;
  const { web, api } = yield* GitHubAddresses;
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const oneAtATime = yield* Semaphore.make(1);
  const pending = new Map<string, Pending>();
  const readKeys = new Map<string, { readonly key: Key; readonly until: number }>();

  const send = (request: HttpClientRequest.HttpClientRequest, key?: string) =>
    client.execute(
      request.pipe(
        HttpClientRequest.prependUrl(api),
        HttpClientRequest.setHeaders({
          accept: "application/vnd.github+json",
          "user-agent": "Lumkin",
          "x-github-api-version": "2022-11-28",
        }),
        key === undefined ? (same) => same : HttpClientRequest.bearerToken(key),
      ),
    );

  const apps = Effect.flatMap(
    secrets.get(secretName),
    Option.match({
      onNone: () => Effect.succeed<ReadonlyArray<App>>([]),
      onSome: (kept) => Effect.orDie(Schema.decodeEffect(SavedApps)(Redacted.value(kept))),
    }),
  );

  const save = Effect.fnUntraced(function* (kept: ReadonlyArray<App>) {
    readKeys.clear();
    if (kept.length === 0) {
      return yield* secrets.remove(secretName);
    }
    const saved = yield* Effect.orDie(Schema.encodeEffect(SavedApps)(kept));

    yield* secrets.set(secretName, Redacted.make(saved));
  });

  const appFor = (owner: string) =>
    Effect.map(apps, (all) =>
      Option.fromUndefinedOr(all.find(({ account }) => isSame(account, owner))),
    );

  const asApp = (made: App, request: HttpClientRequest.HttpClientRequest) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) => send(request, proofOf(made, now))).pipe(
      Effect.tapError((error) =>
        statusOf(error) === 401
          ? Effect.ignore(
              Effect.flatMap(apps, (all) => save(all.filter(({ id }) => id !== made.id))),
            )
          : Effect.void,
      ),
    );

  const remember = Effect.fnUntraced(function* (piece: string) {
    const now = yield* Clock.currentTimeMillis;
    const state = randomBytes(16).toString("base64url");

    for (const [each, { expiresAt }] of pending) {
      if (expiresAt < now || pending.size >= mostKept) {
        pending.delete(each);
      }
    }
    pending.set(state, { piece, expiresAt: now + connectingLasts });
    return state;
  });

  const waitingFor = Effect.fnUntraced(function* (state: string | null) {
    const now = yield* Clock.currentTimeMillis;
    const found = pending.get(state ?? "");

    return found === undefined || found.expiresAt < now ? null : found.piece;
  });

  const installing = ({ slug }: Pick<App, "slug">, state: string) =>
    `${web}/apps/${slug}/installations/new?state=${state}`;

  const isOrganization = (owner: string) =>
    send(HttpClientRequest.get(`/users/${owner}`)).pipe(
      Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Owner)),
      Effect.map(({ type }) => type === "Organization"),
      Effect.orElseSucceed(() => false),
    );

  const connect = Effect.fn("github.connect")(function* (
    piece: string,
    repository: string,
    origin: string,
  ) {
    const owner = ownerOf(repository);
    const state = yield* remember(piece);
    const made = yield* appFor(owner);

    if (Option.isSome(made)) {
      return { go: "install", url: installing(made.value, state) } satisfies Connecting;
    }
    const settings = (yield* isOrganization(owner))
      ? `organizations/${owner}/settings`
      : "settings";

    return {
      go: "make",
      url: `${web}/${settings}/apps/new?state=${state}`,
      manifest: JSON.stringify({
        name: `Lumkin ${randomBytes(4).toString("hex")}`,
        url: origin,
        redirect_url: `${origin}/work/github/made`,
        setup_url: `${origin}/work/github/installed`,
        setup_on_update: true,
        public: false,
        default_permissions: mayAll,
      }),
    } satisfies Connecting;
  });

  const made = Effect.fn("github.made")(function* (code: string, state: string | null) {
    const piece = yield* waitingFor(state);

    if (piece === null || state === null) {
      return yield* new GitHubFailed({ message: "That took too long. Go back and try again." });
    }
    const { id, slug, pem, owner } = yield* send(
      HttpClientRequest.post(`/app-manifests/${encodeURIComponent(code)}/conversions`),
    ).pipe(
      Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Made)),
      Effect.mapError(
        () => new GitHubFailed({ message: "GitHub didn't finish it. Go back and try again." }),
      ),
    );

    const app = { id, slug, account: owner.login, key: Redacted.make(pem) };

    yield* save([...(yield* apps).filter(({ account }) => !isSame(account, app.account)), app]);
    return installing({ slug }, state);
  });

  const installationFor = Effect.fnUntraced(function* (repository: string) {
    const saved = yield* appFor(ownerOf(repository));

    if (Option.isNone(saved)) {
      return Option.none();
    }
    return yield* asApp(
      saved.value,
      HttpClientRequest.get(`/repos/${repository}/installation`),
    ).pipe(
      Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Installation)),
      Effect.map(({ id }) => Option.some({ id, app: saved.value })),
      Effect.catchIf(
        (error) => [401, 404].includes(statusOf(error) ?? 0),
        () => Effect.succeedNone,
      ),
    );
  });

  const unreachable = () => new GitHubFailed({ message: "Couldn't reach GitHub. Try again." });

  const newKey = Effect.fnUntraced(function* (repository: string, purpose: Purpose) {
    const found = yield* installationFor(repository);

    if (Option.isNone(found)) {
      return Option.none<Key>();
    }
    const { id, app } = found.value;
    const { token } = yield* asApp(
      app,
      HttpClientRequest.post(`/app/installations/${id}/access_tokens`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          repositories: [repository.split("/")[1]],
          permissions: permissions[purpose],
        }),
      ),
    ).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Token)));

    return Option.some(token);
  });

  const readKey = (repository: string) =>
    oneAtATime
      .withPermit(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const kept = readKeys.get(repository);

          if (kept !== undefined && kept.until > now) {
            return Option.some(kept.key);
          }
          const key = yield* newKey(repository, "read");

          if (Option.isSome(key)) {
            readKeys.set(repository, { key: key.value, until: now + keyUsedFor });
          }
          return key;
        }),
      )
      .pipe(Effect.mapError(unreachable));

  const keyFor = (repository: string, purpose: Purpose) =>
    Effect.acquireRelease(
      newKey(repository, purpose).pipe(
        Effect.mapError(unreachable),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              new GitHubFailed({
                message: `Lumkin can't get to ${repository} on GitHub any more. Connect it again.`,
              }),
            onSome: Effect.succeed,
          }),
        ),
      ),
      (key) =>
        Effect.ignore(send(HttpClientRequest.delete("/installation/token"), Redacted.value(key))),
    );

  const approved = new Map<string, Approved>();

  const whileApproved =
    (piece: string, push: Omit<Approved, "key">) =>
    <A, E, R>(act: Effect.Effect<A, E, R>) =>
      Effect.flatMap(keyFor(push.repository, "push"), (key) =>
        Effect.acquireUseRelease(
          Effect.sync(() => approved.set(piece, { ...push, key })),
          () => act,
          () => Effect.sync(() => approved.delete(piece)),
        ),
      ).pipe(Effect.scoped);

  const openPullRequest = Effect.fn("github.openPullRequest")(
    function* (
      repository: string,
      { branch, commit, title, description }: PullRequest,
      number: number | null,
    ) {
      const key = Redacted.value(yield* keyFor(repository, "pullRequest"));
      const pulls = `/repos/${repository}/pulls`;
      const opened = HttpIncomingMessage.schemaBodyJson(Opened);
      const there = yield* send(
        HttpClientRequest.get(`/repos/${repository}/git/ref/heads/${branch}`),
        key,
      ).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Branch)));

      if (there.object.sha !== commit) {
        return yield* new GitHubFailed({ message: "The code didn't get to GitHub. Try again." });
      }

      if (number !== null) {
        return yield* send(
          HttpClientRequest.patch(`${pulls}/${number}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ title, body: description }),
          ),
          key,
        ).pipe(Effect.flatMap(opened));
      }
      const { default_branch } = yield* send(
        HttpClientRequest.get(`/repos/${repository}`),
        key,
      ).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(About)));
      const already = send(
        HttpClientRequest.get(pulls).pipe(
          HttpClientRequest.setUrlParams({
            state: "open",
            head: `${ownerOf(repository)}:${branch}`,
          }),
        ),
        key,
      ).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Schema.NonEmptyArray(Opened))));

      return yield* send(
        HttpClientRequest.post(pulls).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            title,
            body: description,
            head: branch,
            base: default_branch,
          }),
        ),
        key,
      ).pipe(
        Effect.flatMap(opened),
        Effect.catchIf(
          (error) => statusOf(error) === 422,
          () => Effect.map(already, ([first]) => first),
        ),
      );
    },
    Effect.scoped,
    Effect.map(({ number, html_url }) => ({ number, url: html_url })),
    Effect.mapError((error) =>
      error instanceof GitHubFailed
        ? error
        : new GitHubFailed({ message: "GitHub didn't open the pull request. Try again." }),
    ),
  );

  const removeFrom = (app: App) =>
    asApp(app, HttpClientRequest.get("/app/installations?per_page=100")).pipe(
      Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Schema.Array(Installation))),
      Effect.flatMap((all) =>
        Effect.forEach(
          all,
          ({ id }) => asApp(app, HttpClientRequest.delete(`/app/installations/${id}`)),
          { discard: true },
        ),
      ),
      Effect.ignore,
    );

  const disconnect = Effect.fn("github.disconnect")(function* () {
    yield* Effect.forEach(yield* apps, removeFrom, { discard: true });
    yield* save([]);
  });

  return {
    accounts: Effect.map(apps, (all) => all.map(({ account }) => account)),
    connect,
    made,
    waitingFor,
    canUse: (repository: string) =>
      Effect.mapError(Effect.map(installationFor(repository), Option.isSome), unreachable),
    readKey,
    rules: new Map<string, Rule>(),
    approved: (piece: string) => approved.get(piece),
    whileApproved,
    openPullRequest,
    disconnect: disconnect(),
  };
});

export class GitHub extends Context.Service<
  GitHub,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<string>, SecretError>;
    readonly connect: (
      piece: string,
      repository: string,
      origin: string,
    ) => Effect.Effect<Connecting, SecretError>;
    readonly made: (
      code: string,
      state: string | null,
    ) => Effect.Effect<string, GitHubFailed | SecretError>;
    readonly waitingFor: (state: string | null) => Effect.Effect<string | null>;
    readonly canUse: (repository: string) => Effect.Effect<boolean, GitHubFailed>;
    readonly readKey: (repository: string) => Effect.Effect<Option.Option<Key>, GitHubFailed>;
    readonly rules: Map<string, Rule>;
    readonly approved: (piece: string) => Approved | undefined;
    readonly whileApproved: (
      piece: string,
      push: Omit<Approved, "key">,
    ) => <A, E, R>(
      act: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | GitHubFailed, Exclude<R, Scope.Scope>>;
    readonly openPullRequest: (
      repository: string,
      pullRequest: PullRequest,
      number: number | null,
    ) => Effect.Effect<{ readonly number: number; readonly url: string }, GitHubFailed>;
    readonly disconnect: Effect.Effect<void, SecretError>;
  }
>()("lumkin/work/GitHub") {
  static readonly layer = Layer.effect(GitHub, make).pipe(
    Layer.provide([FetchHttpClient.layer, LocalSecrets.layer]),
  );
}
