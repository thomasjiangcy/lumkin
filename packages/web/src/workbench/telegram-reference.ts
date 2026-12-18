import { UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import fixtures from "./telegram-reference.json" with { type: "json" };
import {
  type Entry,
  type FilePart,
  groups,
  human,
  type Item,
  type Part,
  type Rendered,
  type Sent,
  type Status,
  tagged,
  userParts,
} from "./telegram-reference.scenarios.ts";

const TelegramReferenceMessage = UiSchema.TaggedEnum({
  PickedWorkspace: { workspace: Schema.Boolean },
});

type H = Html.H<typeof TelegramReferenceMessage.Type>;
type Content = View.Content<typeof TelegramReferenceMessage.Type, never> | string;

const CodePart = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("file"),
    mediaType: Schema.String,
    name: Schema.optionalKey(Schema.String),
    bytes: Schema.NullOr(Schema.Finite),
  }),
]);

const Fixture = Schema.Struct({
  id: Schema.String,
  prompt: Schema.Struct({ plain: Schema.Array(CodePart), workspace: Schema.Array(CodePart) }),
});

const fromCode = new Map(
  Schema.decodeUnknownSync(Schema.Array(Fixture))(fixtures).map((fixture) => [fixture.id, fixture]),
);

const Pic = (h: H) => h.span.class("pic").attrs({ role: "img", "aria-label": "Photo" });

const wave = [8, 14, 22, 12, 26, 18, 9, 20, 28, 15, 10, 22, 16, 7, 12];

const Shown = (h: H, { m }: Sent): ReadonlyArray<Content> => {
  const document = m.document;

  if (m.photo) {
    return [Pic(h)];
  }
  if (m.video) {
    return [
      h.div
        .class("vid", "tall")
        .children(h.i(), h.em(`0:${String(m.video.duration).padStart(2, "0")}`)),
    ];
  }
  if (m.animation) {
    return [h.div.class("vid").children(h.i(), h.em("GIF"))];
  }
  if (m.video_note) {
    return [h.div.class("vid", "round").children(h.i())];
  }
  if (m.voice) {
    return [
      h.div
        .class("wave")
        .children(
          ...wave.map((x) => h.i.attr("style", `height:${x}px`)),
          h.small
            .attr("style", "margin-left:6px;color:var(--ink2)")
            .children(`0:0${m.voice.duration}`),
        ),
    ];
  }
  if (m.audio) {
    return [
      h.div
        .class("doc")
        .children(
          h.span.class("ic").children("MP3"),
          h.span.children(
            m.audio.title,
            h.small(`${m.audio.performer} · ${human(m.audio.file_size)}`),
          ),
        ),
    ];
  }
  if (document) {
    return [
      h.div
        .class("doc")
        .children(
          h.span
            .class("ic")
            .children((document.file_name.split(".").pop() ?? "").toUpperCase().slice(0, 4)),
          h.span.children(
            document.file_name,
            h.small(
              document.file_size === undefined ? "size not given" : human(document.file_size),
            ),
          ),
        ),
    ];
  }
  if (m.sticker) {
    return [h.div.class("stk").children(m.sticker.emoji)];
  }
  if (m.location) {
    return [h.div.class("map").children(`${m.location.latitude}, ${m.location.longitude}`)];
  }
  return [];
};

const Bubble = (h: H, sent: Sent) => {
  const { m, who, at } = sent;
  const words = m.text ?? m.caption;

  return h.div
    .class("b", who !== undefined && "in")
    .children(
      ...(who === undefined ? [] : [h.div.class("who").children(who)]),
      ...(m.forward_origin
        ? [h.div.class("fwd").children(`Forwarded from ${m.forward_origin.sender_user.first_name}`)]
        : []),
      ...(m.reply_to_message ? [h.div.class("quote").children("Photo")] : []),
      ...Shown(h, sent),
      ...(words ? [h.p(words)] : []),
      ...(at === undefined ? [] : [h.span.class("at").children(at)]),
    );
};

const late = (sent: Sent | undefined) =>
  sent?.at?.startsWith("+6") === true || sent?.at?.startsWith("+9") === true;

const Chat = (h: H, tg: ReadonlyArray<Sent>): ReadonlyArray<Content> => {
  const out: Array<Content> = [];

  for (let i = 0; i < tg.length; i++) {
    const sent = tg[i];
    const g = sent?.m.media_group_id;

    if (sent !== undefined && g && tg[i + 1]?.m.media_group_id === g && !late(tg[i + 1])) {
      const items = [sent];
      while (tg[i + 1]?.m.media_group_id === g && !late(tg[i + 1])) {
        const next = tg[++i];
        if (next !== undefined) {
          items.push(next);
        }
      }
      out.push(
        h.div
          .class("b")
          .children(
            h.div.class("album").children(...items.map(() => Pic(h))),
            ...(sent.m.caption ? [h.p(sent.m.caption)] : []),
            h.span
              .class("at")
              .children(`${items.length} items, ${items.map((x) => x.at).join(", ")}`),
          ),
      );
    } else if (sent !== undefined) {
      out.push(Bubble(h, sent));
    }
  }
  return tg.length === 0 ? [] : [h.div.class("chat").children(...out)];
};

const TgJson = (h: H, tg: ReadonlyArray<Sent>) =>
  tg.length > 0
    ? h.pre
        .class("json")
        .children(JSON.stringify(tg.length === 1 ? tg[0]?.m : tg.map((x) => x.m), null, 2))
    : h.p.class("foot").children("Nothing new from Telegram.");

const Media = (h: H, f: FilePart) =>
  f.mediaType === "application/pdf"
    ? h.div
        .class("media")
        .children(
          h.span.class("pdf").children("PDF"),
          h.span(`The PDF itself, ${human(f.size ?? 0)}, as a file part named ${f.name}`),
        )
    : h.div
        .class("media")
        .children(
          h.span.class("pic"),
          h.span(`The picture itself, ${human(f.size ?? 0)}, as an image part`),
        );

const skipped = "\u0000skip:";

const ShowText = (h: H, s: string) => {
  const [first = "", ...rest] = s.split(skipped);

  return h.pre.children(
    first,
    ...rest.flatMap((piece) => {
      const count = /^\d+/.exec(piece)?.[0] ?? "";

      return [h.span.class("skip").children(`⋯ ${count} more lines ⋯`), piece.slice(count.length)];
    }),
  );
};

const PartView = (h: H, p: Rendered) =>
  p.k === "text"
    ? h.div.class("part").children(h.span.class("pk").children("text"), ShowText(h, p.s))
    : h.div
        .class("part")
        .children(
          h.span.class("pk").children(p.f.mediaType === "application/pdf" ? "file" : "image"),
          Media(h, p.f),
        );

type Role = "user" | "assistant" | "tool" | "divider" | "none";

const roleName: Partial<Record<Role, string>> = {
  user: "user",
  assistant: "assistant",
  tool: "tool result",
};

const Model = (h: H, tl: ReadonlyArray<Entry>, ws: boolean) => {
  const blocks: Array<{ readonly role: Role; readonly parts: Array<Content> }> = [];
  let cur: (typeof blocks)[number] | undefined;
  const push = (role: Role, ...parts: ReadonlyArray<Content>) => {
    if (cur !== undefined && cur.role === role && role !== "divider") {
      cur.parts.push(...parts);
    } else {
      cur = { role, parts: [...parts] };
      blocks.push(cur);
    }
  };
  const rendered = (res: ReadonlyArray<Part> | string) =>
    typeof res === "string" ? [{ k: "text" as const, s: res }] : userParts(res, ws);

  for (const e of tl) {
    if (e.none !== undefined) {
      push("none", e.none);
    } else if (e.div !== undefined) {
      push("divider", e.div);
      cur = undefined;
    } else if (e.u !== undefined) {
      push("user", ...tagged(e.u, e.raw ?? userParts(e.c ?? [], ws)).map((p) => PartView(h, p)));
    } else if (e.a !== undefined) {
      push(
        "assistant",
        h.div.class("part").children(h.span.class("pk").children("text"), h.pre(e.a)),
      );
    } else if (e.call !== undefined) {
      push(
        "assistant",
        h.div
          .class("part", "call")
          .children(
            h.span.class("pk").children("call"),
            h.pre(`${e.call.name} ${JSON.stringify(e.call.args)}`),
          ),
      );
    } else if (e.res !== undefined) {
      push(
        "tool",
        h.div
          .class("role")
          .attr("style", e.fail === true ? "color:#f2a99a" : "")
          .children(e.fail === true ? "tool result, failed" : ""),
        ...rendered(e.res).map((p) => PartView(h, p)),
      );
    }
  }

  return h.div
    .class("model")
    .children(
      ...blocks.map((b) =>
        b.role === "none"
          ? h.div.class("nothing").children(...b.parts)
          : b.role === "divider"
            ? h.div.class("divider").children(...b.parts)
            : h.div
                .class("msg", b.role)
                .children(h.div.class("role").children(roleName[b.role] ?? ""), ...b.parts),
      ),
    );
};

const Stored = (h: H, it: Item) => {
  const ev: Array<Content> = [];

  for (const e of it.stOnly ?? it.tl) {
    if (e.c) {
      ev.push(
        h.div.children(
          h.div
            .class("lab")
            .children(`input event ${e.u ?? e.id}${it.stOnly ? ", group thread, no turn" : ""}`),
          h.pre.class("json").children(JSON.stringify(e.c, null, 2)),
        ),
      );
    }
    if (e.raw) {
      ev.push(
        h.div.children(
          h.div.class("lab").children(`input event ${e.u}`),
          h.p
            .class("foot")
            .children("Built from the mention and the stored messages before it, as sketched."),
        ),
      );
    }
    if (e.res !== undefined && typeof e.res !== "string") {
      ev.push(
        h.div.children(
          h.div.class("lab").children("tool-finished content"),
          h.pre.class("json").children(JSON.stringify(e.res, null, 2)),
        ),
      );
    }
  }
  for (const s of it.st ?? []) {
    ev.push(h.div.class("extra").children(s));
  }
  if (ev.length === 0) {
    ev.push(
      h.p.class("foot").children("Only the tool call and its result are added to the thread."),
    );
  }
  return h.div.class("store").children(...ev);
};

const FromCode = (h: H, ids: ReadonlyArray<string>, ws: boolean) =>
  h.details
    .class("code")
    .children(
      h.summary(`Today, from the code${ws ? ", with a workspace" : ""}`),
      ...ids.map((id) =>
        h.div
          .class("model")
          .children(
            h.div
              .class("msg", "user")
              .children(
                h.div.class("role").children(`user · ${id}`),
                ...(fromCode.get(id)?.prompt[ws ? "workspace" : "plain"] ?? []).map((part) =>
                  part.type === "text"
                    ? h.div
                        .class("part")
                        .children(h.span.class("pk").children("text"), h.pre(part.text))
                    : h.div
                        .class("part")
                        .children(
                          h.span.class("pk").children("file"),
                          h.div
                            .class("media")
                            .children(
                              `${part.mediaType}${part.name === undefined ? "" : `, ${part.name}`}, ${part.bytes ?? 0} bytes of a stand-in file`,
                            ),
                        ),
                ),
              ),
          ),
      ),
    );

const chipName: Record<Status, string> = {
  built: "Built",
  proposed: "Proposed",
  gap: "Gap",
  later: "Groups",
};

const Scenario = (h: H, groupId: string, it: Item, index: number, ws: boolean) =>
  h.article
    .class("sc")
    .attr("id", `${groupId}-${index + 1}`)
    .children(
      h.header.children(h.span.class("chip", it.s).children(chipName[it.s]), h.h3(it.t)),
      h.div
        .class("cols")
        .children(
          h.div.class("col").children(h.h4("Telegram sends"), ...Chat(h, it.tg), TgJson(h, it.tg)),
          h.div.class("col").children(h.h4("Lumkin stores"), Stored(h, it)),
          h.div
            .class("col")
            .children(h.h4(`The model gets${ws ? ", with a workspace" : ""}`), Model(h, it.tl, ws)),
        ),
      h.ul
        .class("notes")
        .children(
          ...(it.today === undefined
            ? []
            : [h.li.class("today").children("#156 today: ", h.code(it.today))]),
          ...(it.n ?? []).map((x, j) =>
            h.li.class((it.warn ?? []).includes(j) && "warn").children(x),
          ),
        ),
      ...(it.code === undefined ? [] : [FromCode(h, it.code, ws)]),
    );

const Node = (h: H, hot: boolean, title: string, ...body: ReadonlyArray<Content>) =>
  h.div.class("node", hot && "hot").children(h.b(title), h.span.children(...body));

const Hero = (h: H) =>
  h.section.class("band", "hero").children(
    h.div.class("wrap").children(
      h.div.children(
        h.h1("Telegram files in Lumkin"),
        h.p
          .class("lead")
          .children(
            "Every Telegram message becomes one Lumkin message: an optional text part and at most one file part. Whether the model sees the file depends on three things: whether Lumkin got the bytes, the file's type and its size. Files Lumkin couldn't get stay in the message as a reference, and ",
            h.code("fetch_files"),
            " can try again later.",
          ),
        h.p(
          "Below, each scenario shows what Telegram sends, what Lumkin stores and the exact prompt the model gets, rendered by the same rules as ",
          h.code("packages/server/src/thread/prompt.ts"),
          ". The switch in the bar shows the difference a workspace makes.",
        ),
        h.p(
          "Under each scenario Lumkin can already receive, Today, from the code shows the prompt Lumkin's code produces now, written by ",
          h.code("packages/server/test/integration/telegram-reference.test.ts"),
          ".",
        ),
      ),
      h.div
        .class("flow")
        .attr("aria-label", "How a Telegram file reaches the model")
        .children(
          Node(
            h,
            false,
            "Telegram update",
            "One message, at most one file: ",
            h.code("photo"),
            ", ",
            h.code("document"),
            ", ",
            h.code("video"),
            ", ",
            h.code("voice"),
            "…",
          ),
          Node(
            h,
            false,
            "Map to parts",
            "Caption becomes the text part. The file becomes a file part with its name, type, size and origin.",
          ),
          Node(
            h,
            true,
            "Download",
            "Only if 20 MB or less, with 2 minutes to finish. Success sets the part's hash.",
          ),
          Node(
            h,
            false,
            "Queue",
            "Album items hold the turn until 1 second after the latest one arrives.",
          ),
          Node(h, false, "Input event", "Append-only. Never edited, even after a later fetch."),
          Node(
            h,
            false,
            "Prompt",
            'Each part is rendered: shown whole, as a text page, by name, or as "not downloaded".',
          ),
        ),
      h.div
        .class("loop")
        .children(
          h.div
            .class("node", "miss")
            .children(
              h.b("No hash"),
              h.span("Over 20 MB, failed or timed out. The part keeps its origin."),
            ),
          h.span.class("arrow").children("then later"),
          Node(
            h,
            true,
            "fetch_files { from_messages }",
            "Downloads missing files from those messages. The result carries the file; the original message stays as it was, so the prompt cache holds.",
          ),
        ),
    ),
  );

const sections = [
  ["summary", "Summary"],
  ["one", "One file"],
  ["missing", "Not downloaded"],
  ["several", "Several messages"],
  ["retry", "fetch_files"],
  ["groups", "Groups"],
] as const;

const Bar = (h: H, ws: boolean) =>
  h.nav
    .class("bar")
    .attr("aria-label", "Sections")
    .children(
      h.div.class("wrap").children(
        h.div
          .class("links")
          .children(...sections.map(([id, label]) => h.a.attr("href", `#${id}`).children(label))),
        h.div
          .class("switch")
          .attrs({ role: "group", "aria-label": "Thread workspace" })
          .children(
            ...([false, true] as const).map((on) =>
              h.button
                .attrs({ type: "button", "aria-pressed": on === ws ? "true" : "false" })
                .on("click", TelegramReferenceMessage.PickedWorkspace({ workspace: on }))
                .children(on ? "Workspace" : "No workspace"),
            ),
          ),
      ),
    );

const List = (h: H, title: string, items: ReadonlyArray<ReadonlyArray<Content>>) =>
  h.div.children(h.h3(title), h.ul.children(...items.map((item) => h.li.children(...item))));

const Summary = (h: H) =>
  h.section
    .attr("id", "summary")
    .children(
      h.h2("Where this leaves things"),
      h.div
        .class("sum")
        .children(
          List(h, "Decided", [
            [
              "One file part shape for every source: ",
              h.code("hash"),
              " when Lumkin has the bytes, ",
              h.code("origin"),
              " for where they can be fetched from.",
            ],
            ["Downloads only up to Telegram's 20 MB bot limit, with 2 minutes each."],
            [
              h.code("fetch_files { from_messages: [...] }"),
              " retries missing files, checked against the calling thread.",
            ],
            ["Album items stay separate messages; the turn waits about 1 second for the rest."],
            ["A fetched file arrives in the tool result. The original message is never rewritten."],
          ]),
          List(h, "Open", [
            [
              "Video, voice, audio and round videos as file parts now, or placeholders until transcription.",
            ],
            [
              "A file with no ",
              h.code("file_size"),
              " needs ",
              h.code("size"),
              " to be optional on the part.",
            ],
            ['With no reason stored, "failed" and "never tried" render the same.'],
            [
              "A photo followed by a separate question isn't held, so Lumkin may answer the photo first.",
            ],
          ]),
          List(h, "Gaps found on the way", [
            [
              "A binary file with no NUL byte in its first page is shown to the model as a page of garbled text.",
            ],
            [
              "Replies and forwards lose their context: ",
              h.code("reply_to_message"),
              " and ",
              h.code("forward_origin"),
              " are ignored.",
            ],
            ["A shared location reaches the model without its coordinates."],
            ["Pictures over 5 MB are downloaded but never shown to the model."],
          ]),
        ),
      h.div
        .class("legend")
        .children(
          h.span.children(h.span.class("chip", "built").children("Built"), " on main or in #156"),
          h.span.children(
            h.span.class("chip", "proposed").children("Proposed"),
            " the design above",
          ),
          h.span.children(h.span.class("chip", "gap").children("Gap"), " an existing problem"),
          h.span.children(h.span.class("chip", "later").children("Groups"), " a later slice"),
        ),
      h.p
        .class("foot")
        .attr("style", "margin-top:12px")
        .children(
          "File ids, hashes, sizes and message ids are made up. Telegram's ",
          h.code("from"),
          ", ",
          h.code("chat"),
          " and ",
          h.code("date"),
          " fields are left out.",
        ),
    );

const TelegramReferenceModel = Schema.Struct({ workspace: Schema.Boolean });

export const TelegramReference = Html.component({
  name: "TelegramReference",
  model: TelegramReferenceModel,
  message: TelegramReferenceMessage,
}).make({
  init: () => ({ workspace: false }),
  update: { PickedWorkspace: ($, { workspace }) => $.evolve({ workspace }) },
  view: (h, model) =>
    h.div.class("telegram-reference").children(
      Hero(h),
      Bar(h, model.workspace),
      h.main.class("band").children(
        h.div.class("wrap").children(
          Summary(h),
          ...groups.map((g) =>
            h.section
              .class("group")
              .attr("id", g.id)
              .children(
                h.h2(g.title),
                h.p(g.intro),
                ...g.items.map((it, i) => Scenario(h, g.id, it, i, model.workspace)),
              ),
          ),
        ),
      ),
    ),
});
