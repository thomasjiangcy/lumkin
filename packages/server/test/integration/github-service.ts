import { execFile, spawn } from "node:child_process";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { Effect, Schema } from "effect";

import { serviceAnswering } from "./egress.ts";

const execute = promisify(execFile);
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});

const Claims = Schema.fromJsonString(
  Schema.Struct({ iss: Schema.String, iat: Schema.Int, exp: Schema.Int }),
);
const Wanted = Schema.fromJsonString(
  Schema.Struct({
    repositories: Schema.Array(Schema.String),
    permissions: Schema.Record(Schema.String, Schema.String),
  }),
);
const Pull = Schema.fromJsonString(
  Schema.Struct({
    title: Schema.String,
    body: Schema.String,
    head: Schema.optionalKey(Schema.String),
    base: Schema.optionalKey(Schema.String),
  }),
);

const repository = "octo/site";

const provesApp = (header = "") => {
  const [head = "", claims = "", signature = ""] = header.replace("Bearer ", "").split(".");
  const { iss, iat, exp } = Schema.decodeUnknownSync(Claims)(
    Buffer.from(claims, "base64url").toString(),
  );

  return (
    iss === "7" &&
    exp - iat <= 600 &&
    verify(
      "sha256",
      Buffer.from(`${head}.${claims}`),
      createPublicKey(publicKey),
      Buffer.from(signature, "base64url"),
    )
  );
};

const bodyOf = async (request: IncomingMessage) => {
  const chunks: Array<Buffer> = [];

  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString();
};

const asGitServer = (
  root: string,
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
  query: string,
) => {
  const git = spawn("git", ["http-backend"], {
    env: {
      PATH: process.env["PATH"],
      GIT_PROJECT_ROOT: root,
      GIT_HTTP_EXPORT_ALL: "1",
      REMOTE_USER: "lumkin",
      REQUEST_METHOD: request.method,
      PATH_INFO: path,
      QUERY_STRING: query,
      CONTENT_TYPE: request.headers["content-type"] ?? "",
      HTTP_CONTENT_ENCODING: String(request.headers["content-encoding"] ?? ""),
      GIT_PROTOCOL: String(request.headers["git-protocol"] ?? ""),
      ...(request.headers["content-length"] === undefined
        ? {}
        : { CONTENT_LENGTH: request.headers["content-length"] }),
    },
  });
  const said: Array<Buffer> = [];

  git.stdin.on("error", () => undefined);
  request.pipe(git.stdin);
  git.stdout.on("data", (chunk: Buffer) => said.push(chunk));
  git.on("close", () => {
    const all = Buffer.concat(said);
    const end = all.indexOf("\r\n\r\n");

    for (const line of all.toString("latin1", 0, end).split("\r\n")) {
      const [name = "", value = ""] = line.split(": ");

      if (name === "Status") {
        response.statusCode = Number(value.slice(0, 3));
      } else if (name !== "") {
        response.setHeader(name, value);
      }
    }
    response.end(all.subarray(end + 4));
  });
};

export const startGitHub = Effect.gen(function* () {
  const root = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "lumkin-github-"))),
    (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
  );
  const bare = join(root, `${repository}.git`);
  const git = (...args: ReadonlyArray<string>) =>
    Effect.promise(async () => {
      const { stdout } = await execute("git", [
        "-c",
        "user.name=Octo",
        "-c",
        "user.email=octo@example.com",
        ...args,
      ]);

      return stdout.trim();
    });

  yield* git("init", "--quiet", "--bare", "--initial-branch=main", bare);
  yield* git("-C", bare, "config", "http.receivepack", "true");
  const tree = yield* git("-C", bare, "hash-object", "-t", "tree", "-w", "/dev/null");
  const first = yield* git("-C", bare, "commit-tree", tree, "-m", "Start");

  yield* git("-C", bare, "update-ref", "refs/heads/main", first);

  const github = {
    installed: false,
    asked: new Array<string>(),
    keys: new Map<string, Readonly<Record<string, string>>>(),
    pulls: new Array<typeof Pull.Type>(),
  };

  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const { pathname, searchParams, search } = new URL(request.url ?? "/", "http://github.test");
    const { authorization } = request.headers;
    const json = (status: number, body: unknown) => {
      response.statusCode = status;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(body));
    };
    const key = authorization?.startsWith("Basic ")
      ? Buffer.from(authorization.slice(6), "base64").toString().split(":")[1]
      : authorization?.replace("Bearer ", "");
    const may = github.keys.get(key ?? "");

    if (pathname.startsWith(`/${repository}.git/`)) {
      const writes = pathname.endsWith("receive-pack") || search.includes("receive-pack");

      github.asked.push(`${writes ? "write" : "read"} ${may?.["contents"] ?? "nobody"}`);
      if (may === undefined || (writes && may["contents"] !== "write")) {
        request.resume();
        return json(may === undefined ? 404 : 403, {});
      }
      return asGitServer(root, request, response, pathname, search.slice(1));
    }
    if (pathname === "/app-manifests/good/conversions") {
      return json(201, {
        id: 7,
        slug: "lumkin-7",
        pem: privateKey,
        owner: { login: "octo" },
        webhook_secret: null,
      });
    }
    if (pathname === "/installation/token") {
      github.keys.delete(key ?? "");
      return json(204, null);
    }
    if (pathname.startsWith("/app/") || pathname.endsWith("/installation")) {
      if (!provesApp(authorization)) {
        return json(401, {});
      }
      if (request.method === "DELETE") {
        github.installed = false;
        return json(204, null);
      }
      if (pathname === "/app/installations") {
        return json(200, github.installed ? [{ id: 3 }] : []);
      }
      if (pathname === "/app/installations/3/access_tokens") {
        const { repositories, permissions } = Schema.decodeUnknownSync(Wanted)(
          await bodyOf(request),
        );
        const token = `ghs_${github.keys.size}_${crypto.randomUUID()}`;

        if (repositories.join() !== "site") {
          return json(422, {});
        }
        github.keys.set(token, permissions);
        return json(201, { token });
      }
      return github.installed && pathname === `/repos/${repository}/installation`
        ? json(200, { id: 3 })
        : json(404, {});
    }
    if (pathname.startsWith("/users/")) {
      return json(200, { type: pathname === "/users/acme" ? "Organization" : "User" });
    }
    if (may === undefined) {
      return json(404, {});
    }
    if (pathname.startsWith(`/repos/${repository}/git/ref/`)) {
      const sha = await Effect.runPromise(
        git("-C", bare, "rev-parse", pathname.replace(`/repos/${repository}/git/ref`, "refs")),
      );

      return json(200, { object: { sha } });
    }
    if (pathname === `/repos/${repository}`) {
      return json(200, { default_branch: "main" });
    }
    if (pathname.startsWith(`/repos/${repository}/pulls`)) {
      if (request.method === "GET") {
        return json(
          200,
          github.pulls.flatMap(({ head }, index) =>
            `octo:${head}` === searchParams.get("head")
              ? [{ number: index + 1, html_url: `https://github.com/octo/site/pull/${index + 1}` }]
              : [],
          ),
        );
      }
      if (may["pull_requests"] !== "write") {
        return json(403, {});
      }
      const pull = Schema.decodeUnknownSync(Pull)(await bodyOf(request));
      const number = Number(pathname.split("/")[5] ?? github.pulls.length + 1);

      if (request.method === "POST" && github.pulls.some(({ head }) => head === pull.head)) {
        return json(422, {});
      }
      github.pulls[number - 1] = { ...github.pulls[number - 1], ...pull };
      return json(201, { number, html_url: `https://github.com/octo/site/pull/${number}` });
    }
    return json(404, {});
  };
  const port = yield* serviceAnswering((request, response) => void answer(request, response));
  const url = `http://127.0.0.1:${port}`;

  return {
    port,
    url,
    state: github,
    commitAt: (branch: string) => git("-C", bare, "rev-parse", "--verify", `refs/heads/${branch}`),
    branches: Effect.map(
      git("-C", bare, "for-each-ref", "--format=%(refname:short)", "refs/heads"),
      (all) => all.split("\n"),
    ),
  };
});
