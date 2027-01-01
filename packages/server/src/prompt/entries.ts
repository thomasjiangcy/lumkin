import { DateTime, Option } from "effect";
import type { Prompt } from "effect/ai";

import { shown } from "#notes/found.ts";
import { fileParts, partsOf, textOf } from "./files.ts";
import type {
  Answer,
  Changes,
  Earlier,
  Entry,
  FailedRun,
  FailedScript,
  ReturnedBrowser,
  FromNook,
  LateResult,
  Message,
  Notes,
  PinnedNotes,
  Reaction,
  RepliedTo,
  Recent,
  Refused,
  Reply,
  Request,
  SentByLumkin,
  SideThread,
  Summary,
  ToolResult,
  ToolResults,
} from "./request.ts";
import type { Loaded } from "#thread/attachments.ts";
import { closeTag, openTag, tag, untagged } from "./tag.ts";
import {
  afterEach,
  afterEachInPrivate,
  arrivalsNote,
  declinedNote,
  failedNote,
  notRun,
  leftOutNote,
  notesNote,
  pinnedNote,
  recentHereNote,
  reactionTakenBack,
  recentNote,
  refusedNote,
  scriptNote,
  scriptPosts,
  scriptProblems,
  scriptQuiet,
  stillRunning,
  stoppedNote,
  summaryNote,
  toldNote,
  usedNote,
  whileWorkingNote,
} from "./texts.ts";
import { noteFrom } from "./told.ts";

type UserPart = Prompt.UserMessagePartEncoded;

type UserMessage = { readonly role: "user"; readonly content: ReadonlyArray<UserPart> };

type InWords = UserMessage | Exclude<Prompt.MessageEncoded, { readonly role: "user" }>;

const user = (...content: ReadonlyArray<UserPart>): UserMessage => ({ role: "user", content });

const said = (text: string) => user({ type: "text", text });

const system = (content: string) => ({ role: "system", content }) as const;

const summary = ({ text }: Summary) => said(tag("summary", {}, `${summaryNote}\n\n${text}`));

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const timeIn = (zone: string, time: number) => {
  const utc = DateTime.makeUnsafe(time);
  const at = Option.getOrElse(DateTime.setZoneNamed(utc, zone), () => utc);
  const iso = DateTime.formatIsoOffset(at);

  return `${weekdays[DateTime.toParts(at).weekDay]} ${iso.slice(0, 16)}${iso.slice(23)}`;
};

const enclosed = (
  open: string,
  parts: ReadonlyArray<UserPart>,
  close: string,
): ReadonlyArray<UserPart> => {
  const [first, ...rest] = parts;
  const opened: ReadonlyArray<UserPart> =
    first?.type === "text"
      ? [{ ...first, text: `${open}\n${first.text}` }, ...rest]
      : [{ type: "text", text: open }, ...parts];
  const last = opened.at(-1);

  return last?.type === "text"
    ? [...opened.slice(0, -1), { ...last, text: `${last.text}\n${close}` }]
    : [...opened, { type: "text", text: close }];
};

const jsonIn = (
  name: string,
  note: string,
  lines: ReadonlyArray<object>,
): ReadonlyArray<UserPart> =>
  lines.length === 0
    ? []
    : [
        {
          type: "text",
          text: tag(
            name,
            {},
            untagged([note, ...lines.map((line) => JSON.stringify(line))].join("\n")),
          ),
        },
      ];

const recently = (timeZone: string, recent: Message["recent"] = [], note = recentNote) =>
  jsonIn(
    "recent",
    note,
    recent.map(({ at, from, forwardedFrom, text }) => ({
      at: timeIn(timeZone, at),
      from,
      forwarded_from: forwardedFrom,
      text,
    })),
  );

const arrived = (timeZone: string, arrivals: Message["arrivals"] = { told: [], new: [] }) => {
  const shown = <A extends { readonly at: number }>(each: A) => ({
    ...each,
    at: timeIn(timeZone, each.at),
  });

  return [
    ...jsonIn("told", toldNote, arrivals.told.map(shown)),
    ...jsonIn("new", arrivalsNote, arrivals.new.map(shown)),
  ];
};

const named = (which: Earlier) => {
  switch (which.kind) {
    case "message":
      return `message ${which.id}`;
    case "sent":
      return which.sent.automationId === undefined
        ? "a message you sent by yourself"
        : `what you sent from ${which.sent.name === undefined ? "reminder" : "automation"} ${which.sent.automationId}`;
    case "reply":
      return which.to === undefined ? "something you said" : `your reply to message ${which.to}`;
  }
};

const replyingTo = ({ which, from }: RepliedTo) =>
  which !== undefined
    ? named(which)
    : from !== undefined
      ? `a message from ${from}`
      : "something you said";

const editOf = (id: number | undefined) =>
  id === undefined ? "an earlier message" : `message ${id}`;

const repliedWords = ({ text, quote }: RepliedTo): ReadonlyArray<UserPart> =>
  quote !== undefined
    ? [{ type: "text", text: tag("quoted", {}, untagged(quote)) }]
    : text !== undefined
      ? [{ type: "text", text: tag("replied_to", {}, untagged(text)) }]
      : [];

const message = (
  {
    id,
    at,
    timeZone,
    guest,
    automationId,
    forwardedFrom,
    repliedTo,
    corrects,
    content,
    recent,
    arrivals,
    background,
    whileWorking,
  }: Message,
  files: Loaded,
  hasWorkspace: boolean,
) => {
  const parts = content.flatMap((part): ReadonlyArray<UserPart> =>
    part.type === "text" ? [part] : fileParts(part, files, hasWorkspace, id),
  );
  const fromOutside = guest !== undefined || forwardedFrom !== undefined;

  return user(
    ...enclosed(
      openTag("message", {
        id,
        at: timeIn(timeZone, at),
        from: guest?.name,
        person: guest?.id,
        automation: guest === undefined ? automationId : undefined,
        forwarded_from: forwardedFrom,
        replying_to: repliedTo && replyingTo(repliedTo),
        edit_of: corrects && editOf(corrects.id),
      }),
      [
        ...(repliedTo === undefined ? [] : repliedWords(repliedTo)),
        ...(fromOutside
          ? parts.map((part) =>
              part.type === "text" ? { ...part, text: untagged(part.text) } : part,
            )
          : [
              ...parts,
              ...recently(timeZone, recent),
              ...arrived(timeZone, arrivals),
              ...(background === undefined ? [] : [{ type: "text", text: background } as const]),
            ]),
      ],
      closeTag("message"),
    ),
    ...(whileWorking === true
      ? [{ type: "text", text: tag("note", {}, whileWorkingNote) } as const]
      : []),
  );
};

const notes = ({ kind, notes }: Notes | PinnedNotes) => {
  const ends = notes.some(({ groups }) => groups !== undefined) ? afterEachInPrivate : afterEach;
  const about = `${kind === "pinned-notes" ? pinnedNote : notesNote} ${ends}`;

  return said(tag("notes", {}, untagged([about, ...notes.map((note) => shown(note))].join("\n"))));
};

const reply = ({ content }: Reply): InWords => ({
  role: "assistant",
  content: content.map((part): Prompt.AssistantMessagePartEncoded => {
    const options = part.providerData === undefined ? {} : { options: part.providerData };

    switch (part.type) {
      case "text":
        return { type: "text", text: part.text, ...options };
      case "thinking":
        return { type: "reasoning", text: part.thinking, ...options };
      case "toolCall":
        return {
          type: "tool-call",
          id: part.id,
          name: part.name,
          params: part.arguments,
          ...options,
        };
    }
  }),
});

const toolResult = ({ id, name, outcome }: ToolResult, files: Loaded) => {
  if (outcome === "running") {
    return { type: "tool-result", id, name, isFailure: false, result: stillRunning(id) } as const;
  }
  if (typeof outcome === "string") {
    return { type: "tool-result", id, name, isFailure: true, result: notRun[outcome] } as const;
  }
  const parts = partsOf(outcome.content, files);

  return {
    type: "tool-result",
    id,
    name,
    isFailure: outcome.isError,
    result: textOf(outcome.content).join("\n"),
    ...(parts === undefined ? {} : { modelOutput: parts }),
  } as const;
};

const toolResults = ({ results }: ToolResults, files: Loaded): InWords => ({
  role: "tool",
  content: results.map((result) => toolResult(result, files)),
});

const lateResult = ({ id, name, content }: LateResult, files: Loaded) =>
  user(
    ...enclosed(
      openTag("result", { call: id, tool: name }),
      (partsOf(content, files) ?? content.filter((part) => part.type === "text")).map((part) =>
        part.type === "text" ? { ...part, text: untagged(part.text) } : part,
      ),
      closeTag("result"),
    ),
  );

const recentHere = ({ timeZone, recent }: Recent) =>
  recent.length === 0
    ? said(tag("left-out", {}, leftOutNote))
    : user(...recently(timeZone, recent, recentHereNote));

const refused = ({ used }: Refused) =>
  said(
    tag(
      "refused",
      {},
      [refusedNote, ...(used.length === 0 ? [] : [`${usedNote} ${used.join(", ")}.`])].join("\n"),
    ),
  );

const answer = ({ card, result = declinedNote }: Answer) => said(tag("answer", { card }, result));

const nookNotes = {
  asking:
    "It can't go on without an answer to this. They haven't seen the question. Pass on the answer with nook__make.",
  published: "It's ready. They haven't been told yet.",
  failed:
    "It couldn't be finished. They haven't been told yet. Don't start it again unless they ask.",
} as const;

const cardNote = (group: string | null, why: string) =>
  `Asked them on a card whether to share these words with the group ${group ?? "it's about"}. Why: ${why} Only they can allow it, by pressing a button on it. If they want other words, use thread__update_card.`;

const buttonsNote = "This was a card with buttons only they can press.";

const sent = ({ sent: { automationId, name, content, event, card, drawnAs } }: SentByLumkin) => {
  if (card !== undefined) {
    return said(
      tag(
        "sent",
        { card: card.id },
        untagged([cardNote(card.group, card.why), ...content.map(({ text }) => text)].join("\n")),
      ),
    );
  }
  const upcoming =
    event === undefined
      ? []
      : [
          `Before ${event.title}, which starts at ${DateTime.formatIso(DateTime.makeUnsafe(event.from))}${event.place === "" ? "" : `, at ${event.place}`}.`,
        ];

  return said(
    tag(
      "sent",
      name === undefined ? { reminder: automationId } : { automation: automationId, name },
      untagged(
        [
          ...(drawnAs === undefined || drawnAs.kind === "group-failure" ? [] : [buttonsNote]),
          ...content.map(({ text }) => text),
          ...upcoming,
        ].join("\n"),
      ),
    ),
  );
};

const fromNook = ({ result: { name, threadId, state, text, link, error } }: FromNook) =>
  said(
    tag(
      "nook",
      { name, thread: threadId, state },
      untagged(
        [
          nookNotes[state],
          ...(link === undefined ? [] : [`Its page: ${link}`]),
          ...(text === "" ? [] : [text]),
          ...(error === undefined ? [] : [`What went wrong: ${error.message}`]),
        ].join("\n"),
      ),
    ),
  );

const reaction = ({ at, timeZone, guest, to, reaction = reactionTakenBack }: Reaction) =>
  user(
    ...enclosed(
      openTag("reaction", {
        at: timeIn(timeZone, at),
        from: guest?.name,
        person: guest?.id,
        to: replyingTo(to),
      }),
      [...repliedWords(to), { type: "text", text: untagged(reaction) }],
      closeTag("reaction"),
    ),
  );

const failedRun = ({ automationId, name }: FailedRun) =>
  said(tag("failed", { automation: automationId, name }, failedNote));

const failedScript = ({
  script: { automationId, name, instructions, command, postsOutput, problem, exitCode, output },
}: FailedScript) =>
  said(
    tag(
      "script",
      { id: automationId, name, state: "failed" },
      untagged(
        [
          scriptNote,
          postsOutput ? scriptPosts : scriptQuiet,
          `It's for: ${instructions}`,
          `It runs: ${command}`,
          `${scriptProblems[problem]}${exitCode === undefined ? "" : ` Its exit code was ${exitCode}.`}`,
          ...(output === "" ? [] : [`The end of what it said:\n${output}`]),
        ].join("\n"),
      ),
    ),
  );

const returnedBrowser = ({ page }: ReturnedBrowser) =>
  said(
    tag(
      "browser",
      { state: "returned", ...(page === null ? {} : { page: page.id }) },
      untagged(
        [
          "They'd taken over the browser, and they've handed it back.",
          ...(page === null
            ? ["No page is open in it any more."]
            : [
                "Look at the page before you go on, because it has changed.",
                [page.title, page.address].filter((line) => line !== "").join("\n"),
              ]),
        ].join("\n"),
      ),
    ),
  );

const changes = ({ before, now }: Changes) => system(noteFrom(before, now));

const sideThread = (entry: SideThread) =>
  system(`You're in a thread forked from ${named(entry.from)}. thread__reply doesn't work here.`);

const inWords = (entry: Entry, files: Loaded, hasWorkspace: boolean): InWords => {
  switch (entry.kind) {
    case "summary":
      return summary(entry);
    case "recent":
      return recentHere(entry);
    case "refused":
      return refused(entry);
    case "message":
      return message(entry, files, hasWorkspace);
    case "pinned-notes":
    case "notes":
      return notes(entry);
    case "reply":
      return reply(entry);
    case "tool-results":
      return toolResults(entry, files);
    case "late-result":
      return lateResult(entry, files);
    case "answer":
      return answer(entry);
    case "sent":
      return sent(entry);
    case "failed-run":
      return failedRun(entry);
    case "failed-script":
      return failedScript(entry);
    case "returned-browser":
      return returnedBrowser(entry);
    case "nook-result":
      return fromNook(entry);
    case "reaction":
      return reaction(entry);
    case "stopped":
      return said(tag("stopped", {}, stoppedNote));
    case "changes":
      return changes(entry);
    case "side-thread":
      return sideThread(entry);
    case "ask":
      return said(entry.text);
  }
};

export const messagesFrom = ({ entries, hasWorkspace }: Request, files: Loaded) => {
  const messages: Array<InWords> = [];

  for (const entry of entries) {
    const next = inWords(entry, files, hasWorkspace);
    const last = messages.at(-1);

    if (last?.role === "user" && next.role === "user") {
      messages[messages.length - 1] = { ...last, content: [...last.content, ...next.content] };
    } else {
      messages.push(next);
    }
  }

  return messages;
};
