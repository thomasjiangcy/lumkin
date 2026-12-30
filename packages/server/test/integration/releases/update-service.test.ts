import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Stream } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { rehearsing } from "#database/backups.ts";
import { identityFile } from "#machines/identity.ts";
import { addNook } from "#nooks/nooks.ts";
import { whyFailed } from "#releases/failure.ts";
import { freePort, run } from "../../system/lumkin.ts";
import { addMember, eventually, inControl, second } from "../home.ts";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const signedBy =
  "https://github.com/thomasjiangcy/lumkin/.github/workflows/trial.yml@refs/heads/trial/update";
const saying = (version: string) => `#!/bin/sh\necho ${version}\n`;
const signatures = readFileSync(at("signatures.json"), "utf8");
const failure = "lumkin.update-failed.json";
const whyIn = (folder: string) =>
  whyFailed(join(folder, "lumkin")).pipe(Effect.provide(NodeServices.layer));

type Published = {
  readonly newest?: string;
  readonly file?: string;
  readonly signatures?: string | undefined;
};

const publishing = Effect.fnUntraced(function* (first: Published) {
  const port = yield* freePort;
  const release = { newest: "9.9.9", file: saying("9.9.9"), signatures, stalls: false, ...first };

  yield* Layer.build(
    HttpRouter.serve(
      Layer.mergeAll(
        HttpRouter.add("GET", "/latest", () =>
          Effect.succeed(HttpServerResponse.redirect(`/tag/v${release.newest}`)),
        ),
        HttpRouter.add(
          "GET",
          "/download/:version/:file",
          Effect.map(HttpRouter.params, ({ file }) => {
            if (file !== "lumkin.sigstore.json") {
              const bytes = Stream.succeed(new TextEncoder().encode(release.file));

              return HttpServerResponse.stream(
                release.stalls ? Stream.concat(bytes, Stream.never) : bytes,
              );
            }

            return release.signatures === undefined
              ? HttpServerResponse.empty({ status: 404 })
              : HttpServerResponse.text(release.signatures, { contentType: "application/json" });
          }),
        ),
      ),
      { disableLogger: true },
    ).pipe(Layer.provide(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1" }))),
  );

  return { address: `http://127.0.0.1:${port}`, release };
});

const lumkinHere = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const program = join(folder, "lumkin");

  writeFileSync(program, saying("0.1.0"));
  chmodSync(program, 0o755);

  return { folder, program };
});

type SecondsToAnswer = { readonly newer?: number; readonly older?: number };

const updating = Effect.fnUntraced(function* (
  folder: string,
  address: string,
  { newer = 20, older = 20 }: SecondsToAnswer = {},
) {
  const child = spawn(
    process.execPath,
    [at("run-update.ts"), folder, address, "0.1.0", signedBy, String(newer), String(older)],
    {
      env: { PATH: process.env["PATH"], HOME: join(folder, "home") },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let said = "";
  const closed = new Promise<number | null>((done) => child.on("close", done));

  child.stderr.on("data", (chunk: Buffer) => (said += chunk.toString()));
  yield* Effect.addFinalizer(() => Effect.sync(() => child.kill("SIGKILL")));

  return {
    says: (words: string) =>
      eventually(Effect.suspend(() => (said.includes(words) ? Effect.void : Effect.fail(said)))),
    kill: (signal: NodeJS.Signals) => Effect.sync(() => child.kill(signal)),
    ended: Effect.promise(async () => ({ code: await closed, said })),
  };
});

const update = (folder: string, address: string, within?: SecondsToAnswer) =>
  Effect.flatMap(updating(folder, address, within), ({ ended }) => ended);

const query = (database: string, sql: string) => {
  const open = new DatabaseSync(database, { timeout: 5000 });

  try {
    return open
      .prepare(sql)
      .all()
      .map((row) => Object.values(row)[0]);
  } finally {
    open.close();
  }
};

const running = Effect.fnUntraced(function* (newer: "healthy" | "unhealthy") {
  const { folder, program } = yield* lumkinHere;
  const data = join(folder, "data");
  const port = yield* freePort;
  const home = { root: data, url: `http://localhost:${port}` };
  const health = `http://127.0.0.1:${port}/health`;

  yield* addMember(home, second);
  const nook = yield* inControl(
    home,
    addNook({
      ownerId: second,
      name: "Recipes",
      identifier: "recipes",
      about: "What we cook",
      scene: "cooking",
    }),
  );
  const nookData = join(data, "nooks", nook, "data.db");

  writeFileSync(
    join(folder, "run.sh"),
    `export LUMKIN_DATA_DIR='${data}' LUMKIN_PORT=${port} LUMKIN_URL='${home.url}'
case "$('${program}' version)" in
  0.1.0) [ -e '${join(folder, "broken")}' ] || exec '${process.execPath}' '${at("../../../src/cli/main.ts")}' serve ;;
  9.9.9) exec '${process.execPath}' '${at("newer-lumkin.ts")}' ${newer} ;;
esac
`,
  );
  writeFileSync(
    join(folder, "rehearse.sh"),
    `#!/bin/sh\nexec '${process.execPath}' '${at("newer-lumkin.ts")}' "$@"\n`,
    { mode: 0o755 },
  );
  writeFileSync(join(folder, "service.json"), JSON.stringify({ unit: folder, data, health }));

  const answer = Effect.promise(() =>
    fetch(health).then(
      (response) => response.text(),
      () => "nothing",
    ),
  );
  const started = spawn("sh", [join(folder, "run.sh")], { detached: true, stdio: "ignore" });

  writeFileSync(join(folder, "pid"), String(started.pid));
  yield* Effect.addFinalizer(() =>
    Effect.sync(() =>
      spawnSync("sh", ["-c", `kill -9 "$(cat '${join(folder, "pid")}')" 2>/dev/null`]),
    ),
  );
  yield* eventually(Effect.filterOrFail(answer, (said) => said === old));

  const databases = [
    join(data, "control.db"),
    ...readdirSync(join(data, "people")).map((id) => join(data, "people", id, "lumkin.db")),
    join(data, "nooks", nook, "nook.db"),
  ];

  for (const database of databases) {
    const open = new DatabaseSync(database, { timeout: 5000 });
    open.exec("create table scribbles (words text) strict; insert into scribbles values ('kept')");
    open.close();
  }
  expect(databases).toHaveLength(4);

  return {
    folder,
    program,
    databases,
    nookData,
    answer,
    pid: () => readFileSync(join(folder, "pid"), "utf8"),
    tables: () =>
      databases.map((database) =>
        query(
          database,
          "select name from sqlite_schema where name in ('scribbles', 'later') order by name",
        ),
      ),
    notes: () => databases.map((database) => query(database, "select words from scribbles")),
    leftovers: () => [
      ...readdirSync(folder).filter((file) => file.startsWith("lumkin.") && file !== failure),
      ...readdirSync(data).filter((file) => file === rehearsing),
      ...databases
        .map((database) => join(dirname(database), "backups"))
        .filter(existsSync)
        .flatMap((backups) => readdirSync(backups)),
    ],
  };
});

const old = '{"status":"ok"}';

const each = <A>(value: A) => [value, value, value, value];

const checked = <A, E>(test: Effect.Effect<A, E, Effect.Services<typeof lumkinHere>>) =>
  test.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.live("moves a running Lumkin to the newest release, and clears up once it answers", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({});
    const lumkin = yield* running("healthy");

    const { code, said } = yield* update(lumkin.folder, address);

    expect({ code, said }).toMatchObject({ code: 0, said: expect.stringContaining("to 9.9.9") });
    expect(yield* lumkin.answer).toBe("9.9.9");
    expect(readFileSync(lumkin.program, "utf8")).toBe(saying("9.9.9"));
    expect(lumkin.tables()).toEqual(each(["later"]));
    expect(lumkin.leftovers()).toEqual([]);
  }).pipe(checked),
);

it.live("puts the old program and everyone's data back when the new one never answers", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({});
    const lumkin = yield* running("unhealthy");
    const trying = yield* updating(lumkin.folder, address, { newer: 8 });

    yield* eventually(
      Effect.sync(lumkin.tables).pipe(
        Effect.filterOrFail((tables) => tables.every(([name]) => name === "later")),
      ),
    );
    writeFileSync(lumkin.nookData, "what they added meanwhile");
    const { code, said } = yield* trying.ended;

    expect(code).toBe(1);
    expect(readFileSync(lumkin.nookData, "utf8")).toBe("what they added meanwhile");
    expect(said).toContain("Lumkin 0.1.0 is running again");
    expect(said).toMatch(/didn't answer within (9|\d{2,})s/);
    expect(yield* lumkin.answer).toBe(old);
    expect(readFileSync(lumkin.program, "utf8")).toBe(saying("0.1.0"));
    expect(lumkin.tables()).toEqual(each(["scribbles"]));
    expect(lumkin.notes()).toEqual(each(["kept"]));
    expect(lumkin.leftovers()).toEqual([]);
    expect(yield* whyIn(lumkin.folder)).toEqual({ reason: "start" });
    expect(existsSync(join(lumkin.folder, failure))).toBe(false);
  }).pipe(checked),
);

it.live("leaves the running one alone when the new one can't change a copy of the data", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({});
    const lumkin = yield* running("healthy");
    const before = lumkin.pid();
    const [, , , nook = ""] = lumkin.databases;
    const open = new DatabaseSync(nook, { timeout: 5000 });

    open.exec("drop table scribbles");
    open.close();
    const { code, said } = yield* update(lumkin.folder, address);

    expect(code).toBe(1);
    expect(said).toContain("no such table: scribbles");
    expect(said).toContain("9.9.9 didn't work with a copy of the data, so nothing was changed");
    expect(said).not.toContain("Stopping");
    expect([yield* lumkin.answer, lumkin.pid()]).toEqual([old, before]);
    expect(readFileSync(lumkin.program, "utf8")).toBe(saying("0.1.0"));
    expect(lumkin.tables()).toEqual([["scribbles"], ["scribbles"], ["scribbles"], []]);
    expect(lumkin.leftovers()).toEqual([]);
    expect(yield* whyIn(lumkin.folder)).toEqual({ reason: "data" });
  }).pipe(checked),
);

it.live("doesn't take a try that was cut short for one that worked", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({});
    const lumkin = yield* running("healthy");
    const before = lumkin.pid();

    writeFileSync(join(lumkin.folder, "rehearse.sh"), "#!/bin/sh\nexit 0\n");

    expect(yield* update(lumkin.folder, address)).toEqual({
      code: 1,
      said: expect.stringContaining("so nothing was changed"),
    });
    expect(yield* whyIn(lumkin.folder)).toBeUndefined();

    for (const [says, because] of [
      [
        { reason: "room", missing: 1.2e9 },
        { reason: "room", missing: 1.2e9 },
      ],
      [{ reason: "something newer" }, undefined],
    ]) {
      writeFileSync(
        join(lumkin.folder, "rehearse.sh"),
        `#!/bin/sh\ncat <<'END'\nThis release can't run here: ${JSON.stringify(says)}\nEND\nexit 1\n`,
      );
      yield* update(lumkin.folder, address);
      expect(yield* whyIn(lumkin.folder)).toEqual(because);
    }
    expect([yield* lumkin.answer, lumkin.pid()]).toEqual([old, before]);
  }).pipe(checked),
);

for (const signal of ["SIGINT", "SIGHUP"] as const) {
  it.live(`puts everything back when it gets ${signal} while the new one starts`, () =>
    Effect.gen(function* () {
      const { address } = yield* publishing({});
      const lumkin = yield* running("unhealthy");
      const update = yield* updating(lumkin.folder, address);

      yield* eventually(
        Effect.sync(lumkin.tables).pipe(
          Effect.filterOrFail((tables) => tables.every(([name]) => name === "later")),
        ),
      );
      yield* update.kill(signal);
      const { said } = yield* update.ended;

      expect(said).toContain("Lumkin 0.1.0 is running again");
      expect(yield* lumkin.answer).toBe(old);
      expect(readFileSync(lumkin.program, "utf8")).toBe(saying("0.1.0"));
      expect(lumkin.notes()).toEqual(each(["kept"]));
      expect(lumkin.leftovers()).toEqual([]);
    }).pipe(checked),
  );
}

it.live("says so, and stops trying, when even the old one doesn't come back", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({});
    const lumkin = yield* running("unhealthy");
    const trying = yield* updating(lumkin.folder, address, { older: 4 });

    writeFileSync(join(lumkin.folder, "broken"), "");
    yield* trying.says("Restarting");
    yield* trying.kill("SIGINT");
    const { said } = yield* trying.ended;

    expect(said).toContain("Couldn't get Lumkin 0.1.0 running again");
    expect(readFileSync(lumkin.program, "utf8")).toBe(saying("0.1.0"));
    expect(lumkin.notes()).toEqual(each(["kept"]));
  }).pipe(checked),
);

it.live("picks up an update that was killed while the new one started", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({});
    const lumkin = yield* running("unhealthy");
    const killed = yield* updating(lumkin.folder, address);

    yield* eventually(
      Effect.sync(lumkin.tables).pipe(
        Effect.filterOrFail((tables) => tables.every(([name]) => name === "later")),
      ),
    );
    yield* killed.kill("SIGKILL");
    yield* killed.ended;
    expect(readFileSync(lumkin.program, "utf8")).toBe(saying("9.9.9"));

    const { code, said } = yield* update(lumkin.folder, address, { newer: 5 });

    expect(code).toBe(1);
    expect(said).toContain("Finishing the update to 9.9.9, which was cut short");
    expect(said).toMatch(/didn't answer within ([6-9]|\d{2,})s/);
    expect(said).toContain("Lumkin 0.1.0 is running again");
    expect(yield* lumkin.answer).toBe(old);
    expect(readFileSync(lumkin.program, "utf8")).toBe(saying("0.1.0"));
    expect(lumkin.notes()).toEqual(each(["kept"]));
    expect(lumkin.leftovers()).toEqual([]);
  }).pipe(checked),
);

it.live("leaves the running one alone when it's killed while downloading", () =>
  Effect.gen(function* () {
    const { address, release } = yield* publishing({});
    const lumkin = yield* running("healthy");
    const before = lumkin.pid();

    release.stalls = true;
    const killed = yield* updating(lumkin.folder, address);
    yield* eventually(
      Effect.sync(lumkin.leftovers).pipe(Effect.filterOrFail((files) => files.length > 0)),
    );
    yield* killed.kill("SIGKILL");
    yield* killed.ended;

    expect(readFileSync(lumkin.program, "utf8")).toBe(saying("0.1.0"));
    expect([yield* lumkin.answer, lumkin.pid()]).toEqual([old, before]);

    release.stalls = false;
    expect(yield* update(lumkin.folder, address)).toMatchObject({ code: 0 });
    expect(yield* lumkin.answer).toBe("9.9.9");
    expect(lumkin.leftovers()).toEqual([]);
  }).pipe(checked),
);

for (const { refused, published, says } of [
  {
    refused: "a file that isn't the one that was signed",
    published: { file: `${saying("9.9.9")}echo and more\n` },
    says: "isn't the file that was signed",
  },
  {
    refused: "a file that's another release",
    published: { newest: "9.9.10" },
    says: "doesn't run as 9.9.10 here",
  },
  {
    refused: "a wrong signature",
    published: { signatures: signatures.replaceAll('"sig": "MEU', '"sig": "MEQ') },
    says: "The signature is wrong",
  },
  {
    refused: "a release without a signature",
    published: { signatures: undefined },
    says: "404",
  },
  {
    refused: "an older release",
    published: { newest: "0.0.9" },
    says: "The newest release is 0.0.9, which is older than this one, 0.1.0",
  },
]) {
  it.live(`refuses ${refused}, and changes nothing`, () =>
    Effect.gen(function* () {
      const { address } = yield* publishing(published);
      const { folder, program } = yield* lumkinHere;

      const { code, said } = yield* update(folder, address);

      expect({ code, said }).toEqual({ code: 1, said: expect.stringContaining(says) });
      expect(readFileSync(program, "utf8")).toBe(saying("0.1.0"));
      expect(readdirSync(folder).filter((file) => file !== "home")).toEqual(["lumkin"]);
    }).pipe(checked),
  );
}

it.live("says so when it's already the newest", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({ newest: "0.1.0" });
    const { folder, program } = yield* lumkinHere;

    expect(yield* update(folder, address)).toEqual({
      code: 0,
      said: expect.stringContaining("Lumkin 0.1.0 is already the newest"),
    });
    expect(readFileSync(program, "utf8")).toBe(saying("0.1.0"));
  }).pipe(checked),
);

it.live("updates the program and says to restart it when no service runs it", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({});
    const { folder, program } = yield* lumkinHere;

    expect(yield* update(folder, address)).toEqual({
      code: 0,
      said: expect.stringContaining("so restart it yourself"),
    });
    expect(readFileSync(program, "utf8")).toBe(saying("9.9.9"));
  }).pipe(checked),
);

it.live("leaves a machine at the release of the Lumkin it joined", () =>
  Effect.gen(function* () {
    const { address } = yield* publishing({});
    const { folder, program } = yield* lumkinHere;
    const fs = yield* FileSystem.FileSystem;
    const identity = identityFile(join(folder, "home"));

    yield* fs.makeDirectory(dirname(identity), { recursive: true });
    yield* fs.writeFileString(
      identity,
      JSON.stringify({ address: "https://lumkin.example.com", privateKey: "" }),
    );

    expect(yield* update(folder, address)).toEqual({
      code: 1,
      said: expect.stringContaining("follows the Lumkin at https://lumkin.example.com"),
    });
    expect(readFileSync(program, "utf8")).toBe(saying("0.1.0"));
  }).pipe(checked),
);

it.live("doesn't update when it isn't a release", () =>
  Effect.gen(function* () {
    expect(yield* run(["update"])).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("This isn't a release of Lumkin"),
    });
  }),
);
