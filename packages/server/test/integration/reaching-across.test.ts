import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Clock, DateTime, Effect } from "effect";

import { MemberApi } from "@lumkin/api";
import { Control } from "#control/control.ts";
import { setShared } from "#control/settings.ts";
import { newUnconfirmedSession } from "#login/new-sign-ins.ts";
import { Chrome } from "#browser/chrome.ts";
import { lumkinWith } from "./local-workspaces.ts";
import { WithoutModel } from "../embedding-model.ts";
import { calls, setRules, startEmulator } from "./emulator.ts";
import {
  eventually,
  type Home,
  inControl,
  inControlFile,
  inDatabase,
  type Person,
  savedBy,
  twoPeople,
  using,
} from "./home.ts";
import { AsIfSandboxed } from "./sandboxed.ts";
import { publishingIn, startThings } from "./nooks/publishing-things.ts";

interface ToolCall {
  readonly name: string;
  readonly arguments: Record<string, unknown>;
}

const rows = (person: Person, sql: string) =>
  inDatabase(person, (database) => database.prepare(sql).all());

const valueOf = (person: Person, column: string, from: string) =>
  Effect.map(rows(person, `select ${column} as value from ${from}`), ([row]) => {
    expect(row, from).toBeDefined();

    return String(row?.["value"]);
  });

const idOf = (person: Person, from: string) => valueOf(person, "id", from);

const everythingOf = (person: Person) =>
  Effect.map(
    inDatabase(person, (database) =>
      database
        .prepare("select name from sqlite_schema where type = 'table' order by name")
        .all()
        .map(({ name }) => [name, database.prepare(`select * from "${String(name)}"`).all()]),
    ),
    (tables) => ({
      tables,
      files: readdirSync(person.folder, { recursive: true, encoding: "utf8" })
        .filter((name) => !name.startsWith("lumkin.db"))
        .filter((name) => statSync(join(person.folder, name)).isFile())
        .toSorted()
        .map((name) => [name, readFileSync(join(person.folder, name), "latin1")]),
    }),
  );

const addMachine = (home: Home, person: Person) =>
  inControlFile(home, (database) =>
    database
      .prepare(
        `insert into machines
          (id, member_id, name, public_key, os, os_version, arch, version, last_seen_at, created_at)
          values (?, ?, ?, ?, 'linux', '1', 'x64', '1.0.0', 0, 0)`,
      )
      .run(randomUUID(), person.id, `${person.word} machine`, randomBytes(32)),
  );

const machinesIn = (home: Home) =>
  inControlFile(home, (database) =>
    database
      .prepare("select * from machines")
      .all()
      .map((row) => ({ ...row })),
  );

const addGroup = (person: Person) =>
  inDatabase(person, (database) => {
    const group = randomUUID();

    database.prepare("insert into threads (id, created_at) values (?, 0)").run(group);
    database
      .prepare(
        "insert into external_threads (id, provider, external_id, audience, thread_id, workspace_id, blocked_at, created_at) values (?, 'telegram', '-100', 'shared', ?, ?, null, 0)",
      )
      .run(randomUUID(), group, randomUUID());
  });

const addNote = (person: Person) =>
  inDatabase(person, (database) => {
    const id = randomUUID();
    const text = `Ana likes ${person.word} jam.`;

    database
      .prepare("insert into notes (id, text, writer, created_at) values (?, ?, 'reply', 0)")
      .run(id, text);
    database.prepare("insert into note_words values (?, ?)").run(id, text);
  });

const askForPermission = Effect.fnUntraced(function* (person: Person) {
  const id = randomUUID();
  const asked = {
    service: "google",
    account: `${person.word}@example.com`,
    permission: "write_drafts",
  };

  yield* inDatabase(person, (database) =>
    database
      .prepare(
        `insert into asks (id, thread_id, tool_call_id, kind, detail, created_at)
          select ?, id, ?, 'permission', ?, 0 from threads where main = 1`,
      )
      .run(id, randomUUID(), JSON.stringify(asked)),
  );

  return id;
});

const holdEmails = Effect.fnUntraced(function* (person: Person) {
  const action = {
    kind: "email",
    account: `${person.word}@example.com`,
    to: ["cy@example.com"],
    cc: [],
    bcc: [],
    subject: person.word,
    text: person.word,
    replyTo: null,
  };

  const question = {
    message: "Send it?",
    title: "",
    choices: [{ value: "ALLOW_ONCE", label: "Allow once" }],
    resume: "{}",
  };

  yield* inDatabase(person, (database) => {
    const insert = database.prepare(
      `insert into held_actions
          (id, thread_id, tool_call_id, action, state, question, created_at, changed_at)
        select ?, id, ?, ?, ?, ?, 0, 0 from threads where main = 1`,
    );
    const hold = (state: string, asked: string | null) =>
      insert.run(randomUUID(), randomUUID(), JSON.stringify(action), state, asked);

    hold("waiting", null);
    hold("asked", JSON.stringify(question));
  });
});

const addPasskey = ({ id, word }: Person) =>
  Effect.flatMap(
    Control,
    (control) =>
      control`insert into passkeys ${control.insert({
        credential_id: `passkey-${word}`,
        member_id: id,
        public_key: new Uint8Array([0]),
        counter: 0,
        transports: "[]",
        created_at: 0,
      })}`,
  );

const runNow = Effect.fnUntraced(function* (person: Person) {
  const now = yield* Clock.currentTimeMillis;

  yield* inDatabase(person, (database) =>
    database
      .prepare(
        `insert into automations
          (id, thread_id, name, instructions, trigger, enabled_at, created_at, changed_at)
          select ?, id, 'Now', 'Tell everyone.', ?, ?, 0, 0 from threads where main = 1`,
      )
      .run(randomUUID(), JSON.stringify({ kind: "time", start: now - 1000 }), now - 60_000),
  );
});

const later = "2100-01-01T09:00";

const settlesIn = ({ word }: Person, nextMonth: string): ReadonlyArray<ToolCall> => [
  { name: "workspace__write", arguments: { path: "mine.txt", content: word } },
  { name: "workspace__shell", arguments: { command: `yes ${word} | head -n 20000` } },
  {
    name: "calendar__create_event",
    arguments: { title: `Dinner with ${word}`, starts: `${nextMonth}T19:00` },
  },
  { name: "schedule__create_reminder", arguments: { message: `Buy ${word}.`, at: later } },
  { name: "schedule__create_event_reminder", arguments: { minutes: 10, message: `Pack ${word}.` } },
  {
    name: "schedule__create_automation",
    arguments: {
      name: `About ${word}`,
      instructions: `Look up ${word}.`,
      read_only: false,
      at: later,
    },
  },
  {
    name: "schedule__create_script",
    arguments: {
      name: `Report on ${word}`,
      purpose: `Look up ${word}.`,
      command: `echo ${word}`,
      posts_output: true,
      at: later,
    },
  },
  { name: "settings__connect", arguments: { service: "google", message: "Connect google?" } },
  { name: "machines__add", arguments: { message: "Here you go." } },
  { name: "settings__add_sign_in", arguments: { message: "Here you go." } },
  { name: "settings__show_sign_ins", arguments: { message: "Here you go." } },
  {
    name: "credentials__request",
    arguments: {
      reason: `To check ${word}.`,
      credentials: [
        { variable: "PLANNER_TOKEN", name: `${word} token`, addresses: ["planner.example.com"] },
      ],
    },
  },
  {
    name: "credentials__request",
    arguments: {
      reason: `To check ${word}.`,
      credentials: [{ variable: "ROTA_KEY", name: `${word} key`, addresses: ["rota.example.com"] }],
    },
  },
  { name: "settings__invite_person", arguments: { name: word, message: "Here you go." } },
  { name: "settings__disconnect", arguments: { service: "model", account: "openai_api" } },
  { name: "settings__update", arguments: { key: "model.provider", value: "openai_api" } },
  {
    name: "calendar__share",
    arguments: { calendar: "Personal", group: "Group", level: "details" },
  },
];

const idsOf = Effect.fnUntraced(function* (home: Home, person: Person) {
  const ask = (kind: string) => valueOf(person, "tool_call_id", `asks where kind = '${kind}'`);

  return {
    thread: yield* idOf(person, "threads where parent_event_id is not null"),
    message: yield* idOf(person, "events where type = 'input' order by seq"),
    number: Number(yield* valueOf(person, "max(seq)", "events where type = 'input'")),
    output: yield* idOf(
      person,
      "events where type = 'tool-finished' and data like '%call_id%' order by seq",
    ),
    fileStep: yield* idOf(person, "events where type = 'tool-finished' and data like '%mine.txt%'"),
    call: yield* idOf(person, "tool_call where name = 'workspace__shell'"),
    file: yield* valueOf(person, "hash", "files"),
    event: yield* idOf(person, "calendar_events"),
    calendar: yield* idOf(person, "calendars where main = 1"),
    group: yield* valueOf(person, "thread_id", "external_threads"),
    reminder: yield* idOf(person, "automations where message like 'Buy%'"),
    eventReminder: yield* idOf(person, "automations where message like 'Pack%'"),
    automation: yield* idOf(person, "automations where name like 'About%'"),
    script: yield* idOf(person, "automations where name like 'Report%'"),
    machine: String((yield* machinesIn(home))[0]?.["id"]),
    note: yield* idOf(person, "notes"),
    iosCard: yield* idOf(person, "asks where kind = 'ios'"),
    held: yield* idOf(person, "held_actions where state = 'waiting'"),
    heldAsking: yield* idOf(person, "held_actions where state = 'asked'"),
    openAsk: yield* idOf(person, "asks where kind = 'google'"),
    asksFor: {
      google: yield* ask("google"),
      machine: yield* ask("machine"),
      signIns: yield* ask("sign-ins"),
      invite: yield* ask("invite"),
      disconnect: yield* ask("disconnect"),
      switchModel: yield* ask("switch-model"),
      share: yield* ask("share"),
      credentials: yield* ask("credentials"),
    },
  };
});

type Ids = Effect.Success<ReturnType<typeof idsOf>>;

interface Request {
  readonly to: string;
  readonly params?: Record<string, string>;
  readonly query?: string;
  readonly body?: unknown;
  readonly refused?: number;
}

interface Piece {
  readonly id: string;
  readonly version: number;
  readonly prepared: number;
}

const startPiece = Effect.fnUntraced(function* (
  person: Person,
  page: Effect.Success<ReturnType<typeof using>>,
) {
  const { id } = JSON.parse(
    (yield* page.ask("/api/work", { text: `Plan ${person.word}.`, key: randomUUID() })).text,
  );

  yield* page.ask(`/api/work/${id}`).pipe(
    Effect.filterOrFail(({ text }) => JSON.parse(text).reply !== null),
    eventually,
  );
  const changed = (kind: string, data: unknown) =>
    inDatabase(person, (database) =>
      Number(
        database
          .prepare(
            "insert into work_changes (thread_id, kind, data, created_at) values (?, ?, ?, 0)",
          )
          .run(id, kind, JSON.stringify(data)).lastInsertRowid,
      ),
    );
  const version = yield* changed("drew", {
    look: "sketch",
    shows: "document",
    html: person.word,
    css: "",
    changed: [],
    did: person.word,
  });
  const pullRequest = { title: person.word, commit: "a".repeat(40) };

  yield* changed("uses-repository", { repository: "octo/site" });
  yield* changed("opened", {
    ...pullRequest,
    branch: "lumkin/plan",
    number: 1,
    url: "https://github.com/octo/site/pull/1",
  });
  const prepared = yield* changed("prepared", { ...pullRequest, description: person.word });
  const folder = join(person.folder, "work", id);

  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "plan.txt"), person.word);

  return { id, version, prepared };
});

const requestsFor = (
  ids: Ids,
  signIn: string,
  chatGptState: string,
  modelUrl: string,
  nook: { readonly id: string; readonly first: number },
  piece: Piece,
): ReadonlyArray<Request> => {
  const { thread } = ids;
  const hello = { type: "text", text: "Hello." };
  const file = { type: "file", hash: ids.file };

  return [
    { to: "GET /threads/:id/events", params: { id: thread }, refused: 404 },
    {
      to: "GET /threads/:id/events/earlier",
      params: { id: thread },
      query: "before=1000&showSteps=true",
      refused: 404,
    },
    {
      to: "GET /threads/:id/messages/:eventId",
      params: { id: "main", eventId: ids.message },
      refused: 404,
    },
    {
      to: "GET /threads/:id/outputs/:eventId",
      params: { id: "main", eventId: ids.output },
      refused: 404,
    },
    {
      to: "GET /threads/:id/step-files/:eventId",
      params: { id: "main", eventId: ids.fileStep },
      refused: 404,
    },
    { to: "GET /open-asks/:id", params: { id: ids.openAsk }, refused: 404 },
    { to: "POST /held/:id/approve", params: { id: ids.held }, body: {}, refused: 404 },
    { to: "POST /held/:id/undo", params: { id: ids.held }, body: {}, refused: 404 },
    {
      to: "POST /held/:id/answer",
      params: { id: ids.heldAsking },
      body: { choice: "ALLOW_ONCE" },
      refused: 404,
    },
    { to: "POST /held/:id/discard", params: { id: ids.held }, body: {}, refused: 404 },
    { to: "GET /files/:hash", params: { hash: ids.file }, refused: 404 },
    { to: "POST /threads", body: { parentEventId: ids.message }, refused: 422 },
    {
      to: "POST /threads/:id/messages",
      params: { id: thread },
      body: { content: [hello] },
      refused: 404,
    },
    {
      to: "POST /threads/:id/messages",
      params: { id: "main" },
      body: { content: [hello, file] },
      refused: 422,
    },
    { to: "POST /threads/:id/read", params: { id: thread }, body: { upTo: 1 }, refused: 404 },
    { to: "POST /threads/:id/stop", params: { id: thread }, body: {} },
    {
      to: "POST /threads/:id/asks/:toolCallId/join-code",
      params: { id: "main", toolCallId: ids.asksFor.machine },
      body: {},
      refused: 404,
    },
    {
      to: "POST /threads/:id/asks/:toolCallId/invite-link",
      params: { id: "main", toolCallId: ids.asksFor.invite },
      body: {},
      refused: 404,
    },
    {
      to: "POST /threads/:id/asks/:toolCallId/decline",
      params: { id: "main", toolCallId: ids.asksFor.google },
      body: {},
      refused: 404,
    },
    {
      to: "POST /threads/:id/asks/:toolCallId/switch",
      params: { id: "main", toolCallId: ids.asksFor.switchModel },
      body: {},
      refused: 404,
    },
    {
      to: "POST /threads/:id/asks/:toolCallId/disconnect",
      params: { id: "main", toolCallId: ids.asksFor.disconnect },
      body: {},
      refused: 404,
    },
    {
      to: "POST /threads/:id/asks/:toolCallId/share",
      params: { id: "main", toolCallId: ids.asksFor.share },
      body: {},
      refused: 404,
    },
    {
      to: "POST /threads/:id/asks/:toolCallId/credentials",
      params: { id: "main", toolCallId: ids.asksFor.credentials },
      body: { values: { PLANNER_TOKEN: "mine", ROTA_KEY: "mine" } },
      refused: 404,
    },
    {
      to: "POST /threads/:id/asks/:toolCallId/sign-ins",
      params: { id: "main", toolCallId: ids.asksFor.signIns },
      body: {},
      refused: 404,
    },
    { to: "GET /release" },
    { to: "GET /version" },
    { to: "POST /release/:version/skip", params: release, body: {}, refused: 404 },
    { to: "POST /release/:version/update", params: release, body: {}, refused: 404 },
    { to: "GET /passkeys" },
    { to: "GET /sign-ins" },
    { to: "POST /sign-ins/:id/confirm", params: { id: signIn }, body: {}, refused: 404 },
    { to: "DELETE /sign-ins/:id", params: { id: signIn }, refused: 404 },
    { to: "DELETE /sign-ins" },
    { to: "GET /notifications" },
    { to: "GET /notifications/unread" },
    {
      to: "PUT /notifications",
      body: {
        token: "b".repeat(64),
        app: "io.github.lumkin.test",
        team: "TEAM123456",
        sandbox: false,
        key: Buffer.alloc(32).toString("base64"),
      },
    },
    { to: "DELETE /notifications" },
    {
      to: "POST /connections/apple-push",
      body: { id: "ABCDE12345", key: "mine" },
      refused: 403,
    },
    {
      to: "POST /connections/chatgpt/finish",
      body: { address: `http://127.0.0.1/?state=${chatGptState}&code=theirs` },
      refused: 400,
    },
    { to: "POST /connections/telegram/pairing", body: {}, refused: 404 },
    { to: "POST /connections/whatsapp/pairing", body: {}, refused: 404 },
    { to: "POST /connections/whatsapp", body: {}, refused: 403 },
    { to: "POST /connections/telegram", body: { token: "123:mine" }, refused: 403 },
    {
      to: "POST /connections/telegram/app",
      body: { id: 1234567, hash: "mine" },
      refused: 403,
    },
    { to: "GET /connections" },
    { to: "GET /connections/claude" },
    { to: "GET /connections/telegram" },
    { to: "GET /connections/whatsapp" },
    { to: "GET /connections/google" },
    { to: "POST /files", body: "Someone else's file." },
    { to: "POST /transcripts", body: "Someone else's words." },
    { to: "POST /connections/claude/download", body: {} },
    { to: "DELETE /connections/claude/download" },
    { to: "POST /connections/claude", body: {} },
    { to: "POST /connections/chatgpt/sign-in", body: {} },
    { to: "POST /connections/anthropic", body: { url: modelUrl, key: "mine" } },
    {
      to: "POST /connections/google/client",
      body: { clientId: "1-mine.apps.googleusercontent.com", secret: "GOCSPX-mine" },
      refused: 403,
    },
    { to: "POST /connections/transcription/check", body: {}, refused: 403 },
    {
      to: "POST /connections/cloudflare",
      body: { accountId: "0123456789abcdef0123456789abcdef", token: "mine" },
      refused: 403,
    },
    { to: "GET /connections/transcription/local", refused: 403 },
    { to: "POST /connections/transcription/local", body: {}, refused: 403 },
    { to: "DELETE /connections/transcription/local", refused: 403 },
    { to: "GET /connections/files", refused: 403 },
    {
      to: "POST /connections/files/bucket",
      body: { address: modelUrl, name: "mine", region: "", keyId: "mine", key: "mine" },
      refused: 403,
    },
    { to: "POST /connections/files/server", body: {}, refused: 403 },
    { to: "DELETE /connections/files/old", refused: 403 },
    { to: "GET /connections/backups", refused: 403 },
    {
      to: "POST /connections/backups/bucket",
      body: { address: modelUrl, name: "mine", region: "", keyId: "mine", key: "mine" },
      refused: 403,
    },
    { to: "POST /connections/backups/code", body: {}, refused: 403 },
    { to: "POST /connections/backups/code/saved", body: { id: ids.thread }, refused: 403 },
    { to: "POST /connections/model", body: { provider: "openai_api" } },
    { to: "POST /connections/openai", body: { url: `${modelUrl}/v1`, key: "mine" } },
    { to: "GET /api/nooks" },
    { to: "GET /api/nooks/:id", params: { id: nook.id }, refused: 404 },
    {
      to: "GET /api/nooks/:id/versions/:version/page",
      params: { id: nook.id, version: String(nook.first) },
      refused: 404,
    },
    {
      to: "POST /api/nooks/:id/calls",
      params: { id: nook.id },
      body: { function: "items", input: { done: false }, version: nook.first },
      refused: 404,
    },
    {
      to: "POST /api/nooks/:id/page-failures",
      params: { id: nook.id },
      body: { message: "Mine." },
      refused: 404,
    },
    { to: "GET /api/work" },
    { to: "GET /api/work/:id", params: { id: piece.id }, refused: 404 },
    {
      to: "POST /api/work/:id/messages",
      params: { id: piece.id },
      body: { text: "Mine.", key: randomUUID(), spot: null },
      refused: 404,
    },
    {
      to: "POST /api/work/:id/pull-request",
      params: { id: piece.id },
      body: { version: piece.prepared },
      refused: 404,
    },
    {
      to: "POST /api/work/:id/back",
      params: { id: piece.id },
      body: { version: piece.version },
      refused: 404,
    },
    { to: "DELETE /api/work-connections/github" },
    { to: "GET /api/work/:id/history", params: { id: piece.id }, refused: 404 },
    { to: "GET /api/work/:id/files", params: { id: piece.id }, refused: 404 },
    {
      to: "GET /api/work/:id/file",
      params: { id: piece.id },
      query: "path=plan.txt",
      refused: 404,
    },
  ];
};

const release = { version: "0.29.0" };
const releaseFor = (person: Person) =>
  setShared("release.found", {
    ...release,
    news: { en: [person.word], "zh-Hans": [person.word] },
    skipped: false,
  });

const listens = ["GET /updates", "GET /api/nooks/:id/changes"];
const watchesABrowser = "GET /threads/:id/browser";
const runsCode = "POST /api/work/:id/open";
const startsAPiece = "POST /api/work";
const opensATerminal = "GET /connections/claude/sign-in";
const asksSomeoneOutside = ["POST /connections/parallel", "POST /connections/kernel"];

const everyRequest = Object.values(MemberApi.groups).flatMap(({ endpoints }) =>
  Object.values(endpoints).map(({ method, path }) => `${method} ${path}`),
);

const pathOf = ({ to, params = {}, query }: Request) =>
  to
    .slice(to.indexOf(" ") + 1)
    .replaceAll(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? "")) +
  (query === undefined ? "" : `?${query}`);

const needsTheirs = (ids: Ids): ReadonlyArray<ToolCall> => [
  { name: "outputs__read", arguments: { call_id: ids.call } },
  { name: "outputs__grep", arguments: { call_id: ids.call, pattern: "." } },
  { name: "schedule__create_event_reminder", arguments: { minutes: 5, event: ids.event } },
  { name: "schedule__update_event_reminder", arguments: { id: ids.eventReminder, minutes: 20 } },
  { name: "schedule__update_reminder", arguments: { id: ids.reminder, message: "Changed." } },
  { name: "schedule__update_automation", arguments: { id: ids.automation, name: "Changed" } },
  { name: "schedule__update_script", arguments: { id: ids.script, command: "echo Changed" } },
  { name: "schedule__delete", arguments: { id: ids.automation } },
  { name: "calendar__update_event", arguments: { id: ids.event, title: "Changed" } },
  { name: "calendar__delete_event", arguments: { id: ids.event } },
  { name: "calendar__set_main", arguments: { calendar: ids.calendar } },
  {
    name: "calendar__share",
    arguments: { calendar: ids.calendar, group: ids.group, level: "details" },
  },
  {
    name: "notes__save",
    arguments: {
      text: "Changed.",
      matters_when: "it's changed",
      messages: [ids.number],
      replaces: { notes: [ids.note], why: "changed" },
    },
  },
  { name: "nook__make", arguments: { nook: "Things", brief: "Changed." } },
  { name: "nook__share", arguments: { nook: "Things", with: "Ben", level: "see" } },
  { name: "nook__delete", arguments: { nook: "Things" } },
  { name: "nook__go_back", arguments: { nook: "Things" } },
  { name: "nook__update", arguments: { nook: "Things", name: "Changed", keep_updated: "Changed" } },
  { name: "machines__rename", arguments: { id: ids.machine, name: "Changed" } },
  { name: "thread__close_card", arguments: { card: ids.iosCard } },
  { name: "machines__share", arguments: { id: ids.machine, with: "only_owner" } },
  { name: "machines__remove", arguments: { id: ids.machine } },
  { name: "credentials__remove", arguments: { variable: "PLANNER_TOKEN" } },
];

const needsNothing = (home: Home, ids: Ids, { folder }: Person): ReadonlyArray<ToolCall> => [
  { name: "current_time", arguments: {} },
  { name: "history__query", arguments: { sql: "select * from message_text" } },
  { name: "history__query", arguments: { sql: "select * from calendar_events" } },
  { name: "history__query", arguments: { sql: `attach '${folder}/lumkin.db' as theirs` } },
  { name: "calendar__list_events", arguments: {} },
  { name: "schedule__list", arguments: {} },
  { name: "calendar__list_calendars", arguments: {} },
  { name: "thread__stop_sharing", arguments: { kind: "event", id: ids.event, group: "Group" } },
  { name: "thread__stop_sharing", arguments: { kind: "note", id: ids.note, group: "Group" } },
  { name: "calendar__answer_invitation", arguments: { id: ids.event, answer: "accepted" } },
  { name: "machines__list", arguments: {} },
  { name: "snapshots__list", arguments: {} },
  { name: "credentials__list", arguments: {} },
  {
    name: "credentials__request",
    arguments: {
      reason: "Mine.",
      credentials: [{ variable: "MINE", name: "Mine", addresses: ["planner.example.com"] }],
    },
  },
  { name: "snapshots__change", arguments: { add: ["pandoc"] } },
  { name: "calendar__create_event", arguments: { title: "Mine", starts: "2099-12-30T19:00" } },
  { name: "schedule__create_reminder", arguments: { message: "Mine.", at: later } },
  {
    name: "schedule__create_automation",
    arguments: { name: "Mine", instructions: "Mine.", read_only: false, at: later },
  },
  {
    name: "schedule__create_script",
    arguments: {
      name: "Mine",
      purpose: "Mine.",
      command: "echo Mine",
      posts_output: true,
      at: later,
    },
  },
  { name: "thread__fetch_files", arguments: { from_messages: [ids.number] } },
  { name: "thread__transcribe", arguments: { from_messages: [ids.number] } },
  { name: "thread__reply", arguments: { messageId: ids.number } },
  { name: "thread__send_card", arguments: { card: ids.held } },
  { name: "thread__update_card", arguments: { card: ids.held, words: "Mine" } },
  {
    name: "email__compose",
    arguments: { to: ["cy@example.com"], subject: "Mine", text: "Mine", replaces: ids.held },
  },
  {
    name: "calendar__compose_invitation",
    arguments: {
      title: "Mine",
      starts: "2099-12-30T19:00",
      calendar: ids.calendar,
      guests: [{ email: "cy@example.com" }],
      replaces: ids.held,
    },
  },
  {
    name: "calendar__add_guests",
    arguments: { id: ids.event, guests: [{ email: "cy@example.com" }], replaces: ids.held },
  },
  { name: "web__fetch", arguments: { url: `${home.url}/threads/${ids.thread}/events` } },
  { name: "browser__open", arguments: { url: `${home.url}/threads/${ids.thread}/events` } },
  { name: "browser__act", arguments: { page: "p1", steps: [{ do: "back" }] } },
  { name: "browser__hand_over", arguments: { page: "p1", needs: "sign-in", reason: "To book." } },
  {
    name: "codemode",
    arguments: { code: `return (await import("node:fs")).readdirSync("${folder}")` },
  },
  { name: "documents__search", arguments: { text: "jam" } },
  { name: "documents__read", arguments: { file: "ana@example.com/jam" } },
  { name: "notes__search", arguments: { query: "What jam do they like?" } },
  { name: "settings__connect", arguments: { service: "google", message: "Connect google?" } },
  { name: "machines__add", arguments: { message: "Here you go." } },
  { name: "settings__add_sign_in", arguments: { message: "Here you go." } },
  { name: "settings__show_sign_ins", arguments: { message: "Here you go." } },
  { name: "settings__disconnect", arguments: { service: "model", account: "openai_api" } },
  {
    name: "settings__request_permission",
    arguments: { service: "google", permission: "write_drafts" },
  },
  { name: "settings__read", arguments: {} },
  { name: "settings__update", arguments: { key: "ui.show_steps", value: true } },
  { name: "appearance__read", arguments: {} },
  { name: "appearance__update", arguments: { name: "Mine", colour: "#3f8f5b" } },
];

const searchesTheWeb = ["web__search"];
const readsLumkinsGuides = ["skill__read"];
const canOpenAnyFile = [
  "workspace__read",
  "workspace__watch",
  "thread__send_files",
  "workspace__write",
  "workspace__edit",
  "workspace__shell",
];

const says = (id: string, words: string, tools: ReadonlyArray<ToolCall>) => ({
  id,
  times: 1,
  match: { textContains: words },
  reply: tools.map((tool) => ({ type: "tool_call", ...tool })),
});
const sends = says("send", "Tell everyone.", [
  { name: "thread__send_message", arguments: { text: "It's time." } },
]);
const otherwise = { id: "otherwise", reply: [{ type: "text", text: "Done." }] };

const outcomes = (person: Person, message: string) =>
  Effect.map(
    rows(
      person,
      `select name, failed, result from tool_call where started_at >= (
        select sent_at from message_text where text = '${message}'
      ) order by rowid`,
    ),
    (all) => all.map(({ name, failed, result }) => ({ name, failed, result })),
  );

it.live(
  "finds and changes nothing of another person's, except with the tools that can open any file",
  () =>
    twoPeople(
      ([ana, ben], home) =>
        Effect.gen(function* () {
          const start = Effect.fnUntraced(function* (
            person: Person,
            rules: ReadonlyArray<unknown>,
          ) {
            const model = yield* startEmulator([...rules, otherwise]);
            const page = yield* using(home, person);

            yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: person.word });
            yield* page.ask("/connections/anthropic", { url: model.url, key: person.word });
            yield* inDatabase(person, (database) =>
              database.exec(
                "insert into settings values ('locale.time_zone', '\"Asia/Tokyo\"', 0)",
              ),
            );
            yield* page.send(`I'm ${person.word}.`);
            yield* page.settled(1);
            yield* page.send("Settle in.");
            yield* page.settled(2);

            return { model, page };
          });
          const nextMonth = DateTime.formatIsoDateUtc(
            DateTime.add(yield* DateTime.now, { days: 30 }),
          );
          yield* addGroup(ana);
          const hers = yield* start(ana, [says("settle", "Settle in.", settlesIn(ana, nextMonth))]);
          const his = yield* start(ben, []);

          yield* addMachine(home, ana);
          yield* addNote(ana);
          yield* holdEmails(ana);
          const [first] = (yield* hers.page.events).events;
          yield* hers.page.ask("/threads", { parentEventId: first.id });
          const { hash } = yield* hers.page.upload(`A file about ${ana.word}.`);
          yield* hers.page.ask("/threads/main/messages", {
            content: [
              { type: "text", text: "Keep this." },
              { type: "file", hash },
            ],
          });
          yield* hers.page.settled(3);
          const asksFor = yield* rows(
            ana,
            "select tool_call_id as id from asks where kind = 'credentials' and detail like '%PLANNER%'",
          );
          const gave = yield* hers.page.ask(
            `/threads/main/asks/${String(asksFor[0]?.["id"])}/credentials`,
            { values: { PLANNER_TOKEN: ana.word } },
          );
          expect(gave.status).toBe(204);
          yield* hers.page.settled(4);

          yield* hers.page.ask("/connections/google/client", {
            clientId: `1-${ana.word}.apps.googleusercontent.com`,
            secret: "GOCSPX-hers",
          });
          const chatGpt = yield* hers.page.ask("/connections/chatgpt/sign-in", {});
          const google = yield* hers.page.ask("/connections/google/start");
          const allowing = `/connections/google/start?ask=${yield* askForPermission(ana)}`;

          yield* inControl(home, newUnconfirmedSession(ana.id));
          yield* inControl(home, Effect.andThen(addPasskey(ana), addPasskey(ben)));
          expect((yield* hers.page.ask("/passkeys")).text).toContain(ana.word);
          yield* inControl(home, releaseFor(ana));
          expect((yield* hers.page.ask("/release")).text).toContain(ana.word);
          const signIns = JSON.parse((yield* hers.page.ask("/sign-ins")).text);
          const { id: elsewhere } = signIns.find(({ here }: { here: boolean }) => !here);
          const ids = yield* idsOf(home, ana);
          const piece = yield* startPiece(ana, hers.page);
          const heard = yield* his.page.listen;
          const before = yield* everythingOf(ana);
          const stateIn = (url: unknown) => new URL(String(url)).searchParams.get("state") ?? "";
          yield* inControl(
            home,
            Effect.flatMap(
              Control,
              (control) => control`update members set name = 'Ben' where id = ${ben.id}`,
            ),
          );
          const nook = yield* startThings.pipe(
            Effect.provide(publishingIn(home.root)),
            Effect.scoped,
          );
          const requests = requestsFor(
            ids,
            elsewhere,
            stateIn(JSON.parse(chatGpt.text).url),
            his.model.url,
            nook,
            piece,
          );
          const googleSays = `/connections/google/finish?state=${stateIn(google.location)}&error=no`;

          const send = ({ page }: typeof his, request: Request) =>
            page.ask(pathOf(request), request.body, undefined, request.to.split(" ")[0]);

          for (const request of requests) {
            const { status, text } = yield* send(his, request);

            expect(text, request.to).not.toContain(ana.word);
            expect(status < 300 ? undefined : status, request.to).toBe(request.refused);
          }

          expect((yield* his.page.ask(`/api/nooks/${nook.id}/changes`)).status).toBe(404);
          expect(
            (yield* send(his, { to: watchesABrowser, params: { id: ids.thread } })).status,
          ).toBe(404);
          expect(
            (yield* send(his, { to: runsCode, params: { id: piece.id }, body: {} })).status,
          ).toBe(404);
          expect((yield* his.page.ask(allowing)).status).toBe(404);
          expect((yield* hers.page.ask(allowing)).location).toContain(ana.word);
          expect((yield* his.page.ask(googleSays)).text).toContain(
            "isn't from a sign-in started here",
          );
          expect((yield* hers.page.ask(googleSays)).text).toContain("Google said no");

          const nooks = inControl(
            home,
            Effect.flatMap(Control, (control) =>
              Effect.all([control`select * from nooks`, control`select * from nook_access`]),
            ),
          );
          const nooksBefore = yield* nooks;
          const machinesBefore = yield* machinesIn(home);
          const triesEverything = (model: { readonly url: string }) =>
            setRules(model.url, [
              says("try", "Try everything.", [
                ...needsNothing(home, ids, ana),
                ...needsTheirs(ids),
              ]),
              sends,
              otherwise,
            ]);
          const tries = Effect.fnUntraced(function* (person: Person, { model, page }: typeof his) {
            yield* triesEverything(model);
            yield* runNow(person);
            yield* page.send("Try everything.");
            yield* rows(
              person,
              "select 1 from tool_call where name = 'machines__remove' and failed is not null",
            ).pipe(
              Effect.filterOrFail((found) => found.length > 0),
              eventually,
            );
            yield* rows(
              person,
              "select 1 from events where type = 'sent' and data ->> 'automationId' is not null",
            ).pipe(
              Effect.filterOrFail((found) => found.length > 0),
              eventually,
            );

            return yield* outcomes(person, "Try everything.");
          });
          const refused = yield* tries(ben, his);
          const names = needsTheirs(ids).map(({ name }) => name);
          const lastOf = (all: typeof refused) =>
            names.map((name) => {
              const last = all.findLast((one) => one.name === name);

              return [name, last?.failed === 0 ? "worked" : `failed: ${String(last?.result)}`];
            });

          expect(lastOf(refused)).toEqual(
            names.map((name) => [name, expect.stringMatching(/^failed: /)]),
          );
          expect(JSON.stringify(yield* calls(his.model.url))).not.toContain(ana.word);
          expect(JSON.stringify(yield* calls(his.model.url))).not.toContain("Things to do");
          expect(savedBy(ben.folder)).not.toContain(ana.word);
          expect(yield* everythingOf(ana)).toEqual(before);
          expect(yield* nooks).toEqual(nooksBefore);
          expect(yield* machinesIn(home)).toEqual(machinesBefore);

          const offered = new Set((yield* calls(his.model.url)).flatMap(({ tools }) => tools));
          const used = new Set([
            ...refused.map(({ name }) => name),
            ...searchesTheWeb,
            ...readsLumkinsGuides,
            ...canOpenAnyFile,
          ]);
          expect(used).toEqual(offered);
          expect(
            [
              ...new Set([
                ...requests.map(({ to }) => to),
                ...listens,
                watchesABrowser,
                opensATerminal,
                runsCode,
                startsAPiece,
                ...asksSomeoneOutside,
              ]),
            ].toSorted(),
          ).toEqual(everyRequest.toSorted());

          expect(lastOf(yield* tries(ana, hers))).toEqual(names.map((name) => [name, "worked"]));
          for (const request of requests.filter(({ params }) => params !== undefined)) {
            yield* inControl(home, releaseFor(ana));
            expect((yield* send(hers, request)).status, request.to).toBeLessThan(300);
          }

          const mains = yield* Effect.forEach([ana, ben], (person) =>
            idOf(person, "threads where main = 1"),
          );
          expect(mains.map((id) => heard().includes(id))).toEqual([false, true]);
        }),
      () =>
        lumkinWith({
          workspaces: AsIfSandboxed,
          embedding: WithoutModel,
          chrome: Chrome.layerPlaywrights,
          running: "0.28.0",
        }),
    ),
);
