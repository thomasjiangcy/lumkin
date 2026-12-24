export interface Page {
  readonly lines: ReadonlyArray<string>;
  readonly next?: number;
}

export interface TextPart {
  readonly type: "text";
  readonly text: string;
}

export interface FilePart {
  readonly type: "file";
  hash?: string;
  mediaType: string;
  size?: number;
  name: string;
  origin: { readonly source: string; readonly id: string };
  page?: Page;
}

export type Part = TextPart | FilePart;

export type Rendered =
  | { readonly k: "text"; readonly s: string }
  | { readonly k: "media"; readonly f: FilePart };

type Fields<A> = A & { readonly [key: string]: unknown };

export interface Message {
  readonly message_id: number;
  readonly text?: string;
  readonly caption?: string;
  readonly media_group_id?: string;
  readonly photo?: ReadonlyArray<unknown>;
  readonly video?: Fields<{ readonly duration: number }>;
  readonly animation?: unknown;
  readonly video_note?: unknown;
  readonly voice?: Fields<{ readonly duration: number }>;
  readonly audio?: Fields<{
    readonly title: string;
    readonly performer: string;
    readonly file_size: number;
  }>;
  readonly document?: Fields<{ readonly file_name: string; readonly file_size?: number }>;
  readonly sticker?: Fields<{ readonly emoji: string }>;
  readonly location?: { readonly latitude: number; readonly longitude: number };
  readonly forward_origin?: Fields<{
    readonly sender_user: Fields<{ readonly first_name: string }>;
  }>;
  readonly reply_to_message?: unknown;
}

export interface Sent {
  readonly m: Message;
  readonly who?: string;
  readonly at?: string;
}

export interface Entry {
  readonly u?: number;
  readonly id?: number;
  readonly c?: ReadonlyArray<Part>;
  readonly raw?: ReadonlyArray<Rendered>;
  readonly a?: string;
  readonly call?: { readonly name: string; readonly args: unknown };
  readonly res?: ReadonlyArray<Part> | string;
  readonly fail?: boolean;
  readonly div?: string;
  readonly none?: string;
}

export type Status = "built" | "proposed" | "gap" | "later";

export interface Item {
  readonly t: string;
  readonly s: Status;
  readonly tg: ReadonlyArray<Sent>;
  readonly tl: ReadonlyArray<Entry>;
  readonly stOnly?: ReadonlyArray<Entry>;
  readonly st?: ReadonlyArray<string>;
  readonly today?: string;
  readonly n?: ReadonlyArray<string>;
  readonly warn?: ReadonlyArray<number>;
  readonly code?: ReadonlyArray<string>;
}

export interface Group {
  readonly id: string;
  readonly title: string;
  readonly intro: string;
  readonly items: ReadonlyArray<Item>;
}

const MB = 1024 ** 2;
const T = (text: string): TextPart => ({ type: "text", text });
const O = (id: string) => ({ source: "telegram", id });
const F = (
  name: string,
  mediaType: string,
  size: number | undefined,
  o: { readonly hash?: string; readonly id?: string; readonly page?: Page } = {},
): FilePart => {
  const f: FilePart = {
    type: "file",
    ...(o.hash ? { hash: o.hash } : {}),
    mediaType,
    ...(size !== undefined ? { size } : {}),
    name,
    origin: O(o.id || "BQACAgUAAxkBAAIB…"),
  };
  if (o.page) Object.defineProperty(f, "page", { value: o.page });
  return f;
};
const images = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const textType =
  /^(text\/.+|application\/(json|xml|javascript|x-yaml|yaml|toml|sql|x-sh|octet-stream)|application\/.+\+(json|xml))$/;
const shown = (f: FilePart) =>
  images.has(f.mediaType)
    ? (f.size ?? 0) <= 5 * MB
      ? "whole"
      : "named"
    : f.mediaType === "application/pdf"
      ? (f.size ?? 0) <= 30 * MB
        ? "whole"
        : "named"
      : textType.test(f.mediaType)
        ? "page"
        : "named";
const nameOf = (f: FilePart) =>
  `The file "${f.name}" (${f.mediaType}, ${f.size === undefined ? "size unknown" : `${f.size} bytes`})`;
const pathOf = (f: FilePart) => `attachments/${(f.hash ?? "").slice(0, 8)}/${f.name}`;
export const human = (n: number) =>
  n >= MB ? `${(n / MB).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;
const tooBig =
  'Couldn\'t get "trip.mov": Telegram only gives Lumkin files up to 20 MB. To ask the owner to set up bigger ones, fetch this message on its own.';

const fileParts = (f: FilePart, ws: boolean): ReadonlyArray<Rendered> => {
  if (!f.hash) {
    return [
      { k: "text", s: `${nameOf(f)} isn't downloaded yet. thread__fetch_files can try to get it.` },
    ];
  }
  const how = shown(f);
  const head = ws ? `${nameOf(f)}, at ${pathOf(f)}:` : `${nameOf(f)}:`;
  if (how === "whole")
    return [
      { k: "text", s: head },
      { k: "media", f },
    ];
  if (how === "page" && f.page) {
    const p = f.page;
    const more =
      p.next === undefined
        ? ""
        : ws
          ? `\n[Lines 1–${p.next - 1} shown. More from offset ${p.next}.]`
          : `\n[Lines 1–${p.next - 1} shown. The rest can't be shown yet.]`;
    return [{ k: "text", s: `${head}\n${p.lines.join("\n")}${more}` }];
  }
  return [
    { k: "text", s: ws ? `${nameOf(f)} is at ${pathOf(f)}.` : `${nameOf(f)} can't be shown yet.` },
  ];
};

export const tagged = (id: number, parts: ReadonlyArray<Rendered>): ReadonlyArray<Rendered> => {
  const w = [...parts];
  const open = `<message id="${id}" at="Thu 2026-12-17T17:33+08:00">`;
  const close = "</message>";
  const first = w[0];
  if (first?.k === "text") w[0] = { k: "text", s: `${open}\n${first.s}` };
  else w.unshift({ k: "text", s: open });
  const l = w.at(-1);
  if (l?.k === "text") w[w.length - 1] = { k: "text", s: `${l.s}\n${close}` };
  else w.push({ k: "text", s: close });
  return w;
};
export const userParts = (c: ReadonlyArray<Part>, ws: boolean): ReadonlyArray<Rendered> =>
  c.flatMap((p) => (p.type === "text" ? [{ k: "text" as const, s: p.text }] : fileParts(p, ws)));

const photo = (id: number, cap?: string, extra: Partial<Message> = {}): Message => ({
  message_id: id,
  ...(cap ? { caption: cap } : {}),
  photo: [
    { file_id: "AgACAgUAAxkB…a1", file_size: 1430, width: 90, height: 67 },
    { file_id: "AgACAgUAAxkB…a2", file_size: 22050, width: 320, height: 240 },
    { file_id: "AgACAgUAAxkB…a3", file_size: 184233, width: 1280, height: 960 },
  ],
  ...extra,
});
const doc = (
  id: number,
  name: string,
  mime: string | null,
  size?: number,
  cap?: string,
): Message => ({
  message_id: id,
  ...(cap ? { caption: cap } : {}),
  document: {
    file_id: "BQACAgUAAxkB…d" + id,
    file_unique_id: "AgAD…",
    file_name: name,
    ...(mime ? { mime_type: mime } : {}),
    ...(size !== undefined ? { file_size: size } : {}),
  },
});
const pic = (hash: string, size = 184233, id = "AgACAgUAAxkB…a3") =>
  F("photo.jpg", "image/jpeg", size, { hash, id });

const csvLines = [
  "date,amount,payee,category,account,note",
  "2026-11-01,-42.10,Corner Grocer,food,joint,",
  "2026-11-01,-3.80,Metro,transport,personal,",
  "\u0000skip:474",
  "2026-11-19,-18.00,Pharmacy,health,joint,",
];

export const groups: ReadonlyArray<Group> = [
  {
    id: "one",
    title: "One message, one file",
    intro:
      "Telegram puts at most one file in a message, in a field named after its kind. Each maps to an optional text part (the text or caption) and at most one file part.",
    items: [
      {
        t: "Text only",
        code: ["text"],
        s: "built",
        tg: [{ m: { message_id: 50, text: "what's on tomorrow?" } }],
        tl: [{ u: 410, c: [T("what's on tomorrow?")] }],
        n: [
          "The id in the tag is Lumkin's event id, not Telegram's message_id. Telegram's id is kept in external_messages.",
        ],
      },
      {
        t: "Photo with a caption",
        code: ["photo-caption"],
        s: "built",
        tg: [{ m: photo(52, "Look at this") }],
        tl: [{ u: 412, c: [T("Look at this"), pic("9c41e07a2b")] }],
        n: [
          "Telegram sends the same picture at three sizes. Lumkin takes the largest.",
          "Telegram re-encodes photos as JPEG and gives no file name, so the part is named photo.jpg.",
          "The caption and the file heading are separate text parts; the model gets them in order, then the image.",
          "origin is the proposed addition. #156 stores the part without it.",
        ],
      },
      {
        t: "Photo with no caption",
        code: ["photo"],
        s: "built",
        tg: [{ m: photo(53) }],
        tl: [{ u: 413, c: [pic("3f7d1c55e0", 201544)] }],
        n: ["With no caption, the message tag joins the file's heading."],
      },
      {
        t: "A PDF",
        code: ["pdf"],
        s: "built",
        tg: [{ m: doc(54, "lease.pdf", "application/pdf", 2411520, "Can you check clause 7?") }],
        tl: [
          {
            u: 414,
            c: [
              T("Can you check clause 7?"),
              F("lease.pdf", "application/pdf", 2411520, {
                hash: "e01b9a44c2",
                id: "BQACAgUAAxkB…d54",
              }),
            ],
          },
        ],
        n: [
          "PDFs up to 30 MB go to the model whole. Telegram's 20 MB limit makes 20 MB the real cap here.",
        ],
      },
      {
        t: "A short text file",
        code: ["text-file"],
        s: "built",
        tg: [{ m: doc(55, "notes.txt", "text/plain", 23, "Packing list") }],
        tl: [
          {
            u: 415,
            c: [
              T("Packing list"),
              F("notes.txt", "text/plain", 23, {
                hash: "77ab0e9d13",
                id: "BQACAgUAAxkB…d55",
                page: { lines: ["Pack the tent.", "Buy gas."] },
              }),
            ],
          },
        ],
        n: [
          "Text files are inlined as the first page of workspace__read: up to 1,000 lines or 40,000 bytes, whichever comes first.",
        ],
      },
      {
        t: "A long text file",
        code: ["long-text-file"],
        s: "built",
        tg: [{ m: doc(56, "transactions.csv", "text/csv", 412880) }],
        tl: [
          {
            u: 416,
            c: [
              F("transactions.csv", "text/csv", 412880, {
                hash: "b52e6f0a91",
                id: "BQACAgUAAxkB…d56",
                page: { lines: csvLines, next: 479 },
              }),
            ],
          },
        ],
        n: [
          "5,000 lines of about 83 bytes each, so the 40,000-byte page ends at line 478.",
          "Without a workspace the rest can't be reached. With one, workspace__read can carry on from line 479 at the path given.",
        ],
      },
      {
        t: "A picture over 5 MB, sent as a file",
        code: ["big-picture"],
        s: "built",
        tg: [{ m: doc(57, "screenshot.png", "image/png", 8493056) }],
        tl: [
          {
            u: 417,
            c: [
              F("screenshot.png", "image/png", 8493056, {
                hash: "0d93c7e2f4",
                id: "BQACAgUAAxkB…d57",
              }),
            ],
          },
        ],
        n: [
          "Sending a picture as a file skips Telegram's compression, so it keeps its full size.",
          "Lumkin downloads it, but pictures over 5 MB are never sent to the model, so the model can't see it. The same limit applies to page uploads.",
        ],
      },
      {
        t: "A binary file with no type",
        code: ["binary"],
        s: "built",
        tg: [{ m: doc(58, "export.bin", null, 3145728) }],
        tl: [
          {
            u: 418,
            c: [
              F("export.bin", "application/octet-stream", 3145728, {
                hash: "5ae1d0c7b8",
                id: "BQACAgUAAxkB…d58",
              }),
            ],
          },
        ],
        n: [
          "Telegram leaves out mime_type when it can't tell, so Lumkin stores application/octet-stream, as page uploads do.",
          "Lumkin's text rule counts application/octet-stream as text, but a first page with a NUL byte isn't shown, so a real binary like this one is named instead.",
          "A binary file with no NUL byte in its first page would still arrive as up to 40,000 bytes of garbled characters.",
        ],
      },
      {
        t: "A video",
        code: ["video"],
        s: "built",
        tg: [
          {
            m: {
              message_id: 59,
              caption: "First steps!",
              video: {
                file_id: "BAACAgUAAxkB…v",
                duration: 14,
                width: 1080,
                height: 1920,
                mime_type: "video/mp4",
                file_size: 8812345,
              },
            },
          },
        ],
        tl: [
          {
            u: 419,
            c: [
              T("First steps!"),
              F("video.mp4", "video/mp4", 8812345, { hash: "c4d2a8f190", id: "BAACAgUAAxkB…v" }),
            ],
          },
        ],
        n: [
          "Telegram's video often has no file_name, so it stays unnamed.",
          "The model can't watch it. It learns a video was sent, and with a workspace, where to find it.",
        ],
      },
      {
        t: "A voice message",
        code: ["voice"],
        s: "built",
        tg: [
          {
            m: {
              message_id: 60,
              voice: {
                file_id: "AwACAgUAAxkB…o",
                duration: 7,
                mime_type: "audio/ogg",
                file_size: 28455,
              },
            },
          },
        ],
        tl: [
          {
            u: 420,
            c: [F("voice.ogg", "audio/ogg", 28455, { hash: "91be04f3aa", id: "AwACAgUAAxkB…o" })],
          },
        ],
        n: [
          "No file name. Until transcription exists, the model only knows some audio arrived, and how long it is.",
          "Transcription would later read this stored file and add the text.",
        ],
      },
      {
        t: "A round video message",
        code: ["video-note"],
        s: "built",
        tg: [
          {
            m: {
              message_id: 61,
              video_note: {
                file_id: "DQACAgUAAxkB…n",
                length: 384,
                duration: 9,
                file_size: 1204331,
              },
            },
          },
        ],
        tl: [
          {
            u: 421,
            c: [
              F("video-note.mp4", "video/mp4", 1204331, {
                hash: "2e6c9b07d1",
                id: "DQACAgUAAxkB…n",
              }),
            ],
          },
        ],
        n: [
          "Telegram gives round videos neither a name nor a mime_type, so it's kept as video/mp4 and marked as recorded.",
        ],
      },
      {
        t: "A GIF",
        code: ["gif"],
        s: "built",
        tg: [
          {
            m: {
              message_id: 62,
              animation: {
                file_id: "CgACAgUAAxkB…g",
                file_name: "giphy.mp4",
                mime_type: "video/mp4",
                duration: 3,
                file_size: 482113,
              },
              document: {
                file_id: "CgACAgUAAxkB…g",
                file_name: "giphy.mp4",
                mime_type: "video/mp4",
                file_size: 482113,
              },
            },
          },
        ],
        tl: [
          {
            u: 422,
            c: [F("giphy.mp4", "video/mp4", 482113, { hash: "6b0f3e91c5", id: "CgACAgUAAxkB…g" })],
          },
        ],
        n: [
          "Telegram sends GIFs as MP4 video, and also fills in document for older bots.",
          "#156 matches that document field, so GIFs are already downloaded as files, probably not on purpose. The model can't play them.",
        ],
      },
      {
        t: "An audio file",
        code: ["audio"],
        s: "built",
        tg: [
          {
            m: {
              message_id: 63,
              audio: {
                file_id: "CQACAgUAAxkB…u",
                duration: 1834,
                performer: "Ada",
                title: "Interview",
                file_name: "interview.mp3",
                mime_type: "audio/mpeg",
                file_size: 6291456,
              },
            },
          },
        ],
        tl: [
          {
            u: 423,
            c: [
              F("interview.mp3", "audio/mpeg", 6291456, {
                hash: "f2a7c3d806",
                id: "CQACAgUAAxkB…u",
              }),
            ],
          },
        ],
        n: ["performer is dropped, and title is only used when there's no file name."],
      },
      {
        t: "A sticker",
        code: ["sticker"],
        s: "built",
        tg: [
          {
            m: {
              message_id: 64,
              sticker: {
                file_id: "CAACAgUAAxkB…s",
                emoji: "😀",
                width: 512,
                height: 512,
                is_animated: false,
                is_video: false,
                type: "regular",
                file_size: 23456,
              },
            },
          },
        ],
        tl: [{ u: 424, c: [T("[sent a sticker]")] }],
        n: [
          "Unchanged. A static sticker is a WebP picture and could be shown; animated ones are Lottie (.tgs) and video ones WebM.",
          "The emoji is dropped, though it says what the sticker means.",
        ],
      },
      {
        t: "A location",
        code: ["location", "venue", "contact", "poll", "dice"],
        s: "gap",
        tg: [{ m: { message_id: 65, location: { latitude: 35.2324, longitude: 139.1069 } } }],
        tl: [{ u: 425, c: [T("[sent a location]")] }],
        n: [
          "Unchanged, and the coordinates are lost. Contacts, polls, places and dice roll the same way: the model only learns the kind.",
          'A place even says "[sent a location]", not "a place": a venue also fills in location, which Lumkin checks first.',
        ],
        warn: [0],
      },
    ],
  },
  {
    id: "missing",
    title: "Files Lumkin doesn't get",
    intro:
      "The part keeps its name, type, size and origin but has no hash. Nothing is lost: thread__fetch_files can try again, except for files over 1 GB.",
    items: [
      {
        t: "Over 20 MB",
        code: ["too-big"],
        s: "proposed",
        tg: [{ m: doc(66, "trip.mov", "video/quicktime", 327155712, "Our trip") }],
        tl: [
          {
            u: 426,
            c: [
              T("Our trip"),
              F("trip.mov", "video/quicktime", 327155712, { id: "BQACAgUAAxkB…d66" }),
            ],
          },
        ],
        today:
          "[sent trip.mov, too big to download, as Telegram gives bots files up to 20 MB] Our trip",
        n: [
          "Telegram says the size up front, so Lumkin never calls getFile.",
          "thread__fetch_files gets it through the owner's Telegram API key, up to 1 GB. Without one, Lumkin asks for it with a card.",
        ],
      },
      {
        t: "The download fails",
        code: ["failed"],
        s: "proposed",
        tg: [{ m: doc(67, "plan.pdf", "application/pdf", 1048576) }],
        tl: [
          { u: 427, c: [F("plan.pdf", "application/pdf", 1048576, { id: "BQACAgUAAxkB…d67" })] },
        ],
        today: "[sent plan.pdf, which Lumkin couldn't download]",
        n: [
          "The message still arrives and the turn still starts.",
          "No reason is stored, so the model can't say why it failed; thread__fetch_files says so if it fails again.",
        ],
      },
      {
        t: "The download takes over 2 minutes",
        code: ["stalled"],
        s: "proposed",
        tg: [{ m: doc(68, "site-photos.zip", "application/zip", 19922944) }],
        tl: [
          {
            u: 428,
            c: [F("site-photos.zip", "application/zip", 19922944, { id: "BQACAgUAAxkB…d68" })],
          },
        ],
        today: "[sent site-photos.zip, which Lumkin couldn't download]",
        n: ["Lumkin stops after 2 minutes. It renders the same as a failure."],
      },
      {
        t: "No file_size, and it turns out too big",
        code: ["unknown-size"],
        s: "proposed",
        tg: [{ m: doc(69, "dump.sql", "application/sql") }],
        tl: [
          { u: 429, c: [F("dump.sql", "application/sql", undefined, { id: "BQACAgUAAxkB…d69" })] },
        ],
        st: [
          'getFile answers {"ok":false,"error_code":400,"description":"Bad Request: file is too big"}',
          "size is optional on the part, because Telegram didn't say.",
        ],
        today: "[sent dump.sql, which Lumkin couldn't download]",
        n: [
          "file_size is optional in Telegram's documents, so this can happen.",
          "The size is unknown, so the part can't show it was too big. The model sees the retry wording, and thread__fetch_files then reports that Telegram says it's too big.",
        ],
      },
    ],
  },
  {
    id: "several",
    title: "Several messages",
    intro:
      "Consecutive messages become consecutive input events. When they're taken in the same turn, they reach the model as one user message with several tags.",
    items: [
      {
        t: "An album that arrives together",
        code: ["album"],
        s: "proposed",
        tg: [
          { m: photo(70, "Trip photos", { media_group_id: "13477021" }), at: "+0.00 s" },
          { m: photo(71, "", { media_group_id: "13477021" }), at: "+0.08 s" },
          { m: photo(72, "", { media_group_id: "13477021" }), at: "+0.11 s" },
        ],
        tl: [
          { u: 430, c: [T("Trip photos"), pic("a1c09e3b72")] },
          { u: 431, c: [pic("d84f2a6c19", 192210)] },
          { u: 432, c: [pic("47e0b5d9a3", 176004)] },
        ],
        st: [
          "Each queue entry holds the turn until 1 second after the latest album item: +1.11 s.",
        ],
        n: [
          "Telegram sends no count or last-item flag; only media_group_id ties them together.",
          "Only one item has the caption, usually the first.",
        ],
      },
      {
        t: "An album item arrives while Lumkin is working",
        s: "built",
        tg: [
          { m: photo(70, "Trip photos", { media_group_id: "13477021" }), at: "+0.00 s" },
          { m: photo(71, "", { media_group_id: "13477021" }), at: "+0.08 s" },
          { m: photo(72, "", { media_group_id: "13477021" }), at: "+6.40 s" },
        ],
        tl: [
          { u: 430, c: [T("Trip photos"), pic("a1c09e3b72")] },
          { u: 431, c: [pic("d84f2a6c19", 192210)] },
          {
            call: {
              name: "web__search",
              args: { query: "Hakone ryokan with private outdoor bath" },
            },
          },
          { div: "Message 432 arrives before the next step" },
          {
            res: "Not run, because the owner wrote again first. Call it again if it still fits.",
            fail: true,
          },
          { u: 432, c: [pic("47e0b5d9a3", 176004)] },
          {
            a: "With the third photo, it looks like you stayed at the lake rather than in town. Want me to look for…",
          },
        ],
        n: [
          "This is today's behaviour for any message sent mid-turn: before each step, Lumkin takes what has arrived. Tool calls the model asked for aren't run, so it can decide again with everything in front of it.",
        ],
      },
      {
        t: "An album item arrives after Lumkin replied",
        s: "built",
        tg: [
          { m: photo(70, "Trip photos", { media_group_id: "13477021" }), at: "+0.00 s" },
          { m: photo(71, "", { media_group_id: "13477021" }), at: "+0.08 s" },
          { m: photo(72, "", { media_group_id: "13477021" }), at: "+9.00 s" },
        ],
        tl: [
          { u: 430, c: [T("Trip photos"), pic("a1c09e3b72")] },
          { u: 431, c: [pic("d84f2a6c19", 192210)] },
          { a: "Lovely! The lake shot is great. Was this Hakone?" },
          { div: "Turn ends. Message 432 starts a new one" },
          { u: 432, c: [pic("47e0b5d9a3", 176004)] },
          { a: "And the ryokan too. That outdoor bath looks…" },
        ],
        n: ["Awkward but nothing is lost: the model sees its own reply, then the late photo."],
      },
      {
        t: "A photo, then a separate question",
        code: ["photo-then-question"],
        s: "gap",
        tg: [
          { m: photo(73), at: "+0.0 s" },
          { m: { message_id: 74, text: "what plant is this?" }, at: "+4.0 s" },
        ],
        tl: [
          { u: 433, c: [pic("08c5e7a1d2", 156780)] },
          { a: "Nice plant! Where did you take this?" },
          { div: "Turn ends. Message 434 starts a new one" },
          { u: 434, c: [T("what plant is this?")] },
          { a: "It's a Monstera deliciosa…" },
        ],
        n: [
          "Not an album, so nothing holds the turn. Lumkin answers the photo before the question arrives.",
          "A fix to weigh: hold briefly after a file with no caption, too.",
        ],
      },
      {
        t: "A forwarded photo",
        code: ["forwarded"],
        s: "built",
        tg: [
          {
            m: photo(75, "", {
              forward_origin: {
                type: "user",
                sender_user: { id: 222, first_name: "Chanel" },
                date: 1797400000,
              },
            }),
          },
        ],
        tl: [{ u: 435, c: [pic("b9e1c04f77", 143320)] }],
        n: [
          "Maps like any photo. The name in forward_origin is kept beside the content, and the model reads it on the message's tag. The same goes for forwarded text.",
        ],
      },
      {
        t: "A reply to an older photo",
        code: ["reply"],
        s: "gap",
        tg: [{ m: { message_id: 76, text: "what about this one?", reply_to_message: photo(53) } }],
        tl: [{ u: 436, c: [T("what about this one?")] }],
        n: [
          'reply_to_message is ignored, so the model can\'t tell which photo "this one" is.',
          "external_messages already maps Telegram's message 53 to Lumkin's message 413, so a note like \"replying to message 413\" is within reach.",
        ],
      },
    ],
  },
  {
    id: "retry",
    title: "Retrying with thread__fetch_files",
    intro:
      "thread__fetch_files { from_messages } fetches every missing file in the messages named. Each message is checked against the calling thread. The fetched file comes back in the tool result, and the original message is left as it was.",
    items: [
      {
        t: "A retry that works",
        s: "proposed",
        tg: [{ m: doc(67, "plan.pdf", "application/pdf", 1048576) }],
        tl: [
          { u: 427, c: [F("plan.pdf", "application/pdf", 1048576, { id: "BQACAgUAAxkB…d67" })] },
          { call: { name: "thread__fetch_files", args: { from_messages: [427] } } },
          {
            res: [
              T("Message 427:"),
              F("plan.pdf", "application/pdf", 1048576, {
                hash: "e5f0a17c3d",
                id: "BQACAgUAAxkB…d67",
              }),
            ],
          },
        ],
        n: [
          "Message 427 keeps saying the file isn't downloaded. Rewriting it would break the prompt cache for everything after it.",
          "The PDF is in the thread from now on, through the tool result.",
        ],
      },
      {
        t: "Several messages, mixed results",
        s: "proposed",
        tg: [
          { m: doc(67, "plan.pdf", "application/pdf", 1048576) },
          { m: doc(66, "trip.mov", "video/quicktime", 327155712, "Our trip") },
        ],
        tl: [
          { u: 427, c: [F("plan.pdf", "application/pdf", 1048576, { id: "BQACAgUAAxkB…d67" })] },
          {
            u: 426,
            c: [
              T("Our trip"),
              F("trip.mov", "video/quicktime", 327155712, { id: "BQACAgUAAxkB…d66" }),
            ],
          },
          { call: { name: "thread__fetch_files", args: { from_messages: [427, 426] } } },
          {
            res: [
              T("Message 427:"),
              F("plan.pdf", "application/pdf", 1048576, {
                hash: "e5f0a17c3d",
                id: "BQACAgUAAxkB…d67",
              }),
              T("Message 426:"),
              T(tooBig),
            ],
          },
        ],
        n: [
          "Each message gets its own entry. One failure doesn't sink the rest.",
          "This is what comes back while there's no Telegram API key. With one, the file comes back like any other.",
        ],
      },
      {
        t: "Nothing to fetch, or not this thread's",
        s: "proposed",
        tg: [],
        tl: [
          { call: { name: "thread__fetch_files", args: { from_messages: [999, 412] } } },
          {
            res: "Message 999: there's no such message in this thread.\nMessage 412: nothing to fetch. Its files are already here.",
          },
        ],
        n: [
          "A message from another thread is refused exactly like one that doesn't exist, so a group thread can't probe the owner's DM.",
        ],
      },
      {
        t: "Still failing",
        s: "proposed",
        tg: [],
        tl: [
          { call: { name: "thread__fetch_files", args: { from_messages: [427, 429] } } },
          {
            res: 'Message 427: "plan.pdf" still couldn\'t be downloaded: Telegram didn\'t answer. Try again later.\nMessage 429: Telegram says "dump.sql" is too big for bots to download. Ask the owner to send it another way.',
            fail: true,
          },
        ],
        n: [
          "The result is a failure only when every message fails.",
          "This is where the reason shows up, since it isn't stored on the part.",
        ],
      },
    ],
  },
  {
    id: "groups",
    title: "In a group",
    intro:
      "A later slice, sketched so the file design fits it. Chatter is stored as it arrives but starts no turn; only a mention does. Files nobody asked about are never downloaded.",
    items: [
      {
        t: "A photo nobody mentions Lumkin about",
        s: "later",
        tg: [{ m: photo(301, ""), who: "Ben" }],
        tl: [
          {
            none: "Nothing goes to the model. The message is stored with Ben as its author and the photo as a reference.",
          },
        ],
        stOnly: [{ id: 977, c: [F("photo.jpg", "image/jpeg", 210334, { id: "AgACAgUAAxkB…b1" })] }],
        n: ["Like OpenClaw and Hermes, Lumkin skips downloading group media until it matters."],
      },
      {
        t: "A mention later",
        s: "later",
        tg: [
          { m: photo(301, ""), who: "Ben" },
          { m: { message_id: 302, text: "anyone been to this ramen place?" }, who: "Chanel" },
          { m: { message_id: 303, text: "@LumkinBot is this place any good?" }, who: "Chanel" },
        ],
        tl: [
          {
            u: 980,
            raw: [
              {
                k: "text",
                s: "[12 messages since you last spoke here. query_threads can look further back.]",
              },
              {
                k: "text",
                s: 'Ben (message 977): The file "photo.jpg" (image/jpeg, 210334 bytes) isn\'t downloaded yet. thread__fetch_files can try to get it.',
              },
              { k: "text", s: "Chanel (message 978): anyone been to this ramen place?" },
              { k: "text", s: "Chanel: @LumkinBot is this place any good?" },
            ],
          },
          { call: { name: "thread__fetch_files", args: { from_messages: [977] } } },
          {
            res: [
              T("Message 977:"),
              F("photo.jpg", "image/jpeg", 210334, { hash: "c03e9f5a81", id: "AgACAgUAAxkB…b1" }),
            ],
          },
          {
            a: "From the photo it looks like a tonkotsu place, and the queue outside is a good sign…",
          },
        ],
        n: [
          "The wording of the mention note and how many recent messages come with it are still open.",
        ],
      },
      {
        t: "A mention with a photo",
        s: "later",
        tg: [{ m: photo(304, "@LumkinBot what's this dish?"), who: "Chanel" }],
        tl: [
          {
            u: 990,
            raw: [
              { k: "text", s: "Chanel: @LumkinBot what's this dish?" },
              ...fileParts(pic("7d2b0e4c96", 164908), false),
            ],
          },
        ],
        n: ["The mention is about this photo, so it's downloaded straight away, as in the DM."],
      },
    ],
  },
];
