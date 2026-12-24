import type { IncomingMessage } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { DateTime, Schema } from "effect";

const Header = Schema.Struct({ name: Schema.String, value: Schema.String });

interface Part {
  readonly partId?: string;
  readonly filename?: string;
  readonly mimeType?: string;
  readonly headers?: ReadonlyArray<typeof Header.Type>;
  readonly body?: { readonly data?: string };
  readonly parts?: ReadonlyArray<Part>;
}

const Part = Schema.Struct({
  partId: Schema.optionalKey(Schema.String),
  filename: Schema.optionalKey(Schema.String),
  mimeType: Schema.optionalKey(Schema.String),
  headers: Schema.optionalKey(Schema.Array(Header)),
  body: Schema.optionalKey(Schema.Struct({ data: Schema.optionalKey(Schema.String) })),
  parts: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<Part> => Part))),
});

const Message = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  snippet: Schema.String,
  labelIds: Schema.Array(Schema.String),
  internalDate: Schema.String,
  payload: Part,
});
const Thread = Schema.Struct({ messages: Schema.Array(Message) });
const Draft = Schema.Struct({ id: Schema.String, message: Message });
const Listed = Schema.Struct({
  threads: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String }))),
  drafts: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String }))),
  nextPageToken: Schema.optionalKey(Schema.String),
});
const Refused = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) });

const Arguments = Schema.Struct({
  query: Schema.optionalKey(Schema.String),
  pageSize: Schema.optionalKey(Schema.Int),
  pageToken: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(Schema.String),
  messageId: Schema.optionalKey(Schema.String),
  draftId: Schema.optionalKey(Schema.String),
  replyToMessageId: Schema.optionalKey(Schema.String),
  labelIds: Schema.optionalKey(Schema.Array(Schema.String)),
  to: Schema.optionalKey(Schema.Array(Schema.String)),
  cc: Schema.optionalKey(Schema.Array(Schema.String)),
  subject: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Schema.String),
});

const partsOf = (part: Part): ReadonlyArray<Part> => [part, ...(part.parts ?? []).flatMap(partsOf)];

const addressesIn = (value: string) =>
  value === ""
    ? []
    : value.split(",").map((each) => {
        const [, name = "", address = each.trim()] =
          /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(each) ?? [];
        return { name, address };
      });

const shown = ({ id, snippet, labelIds, internalDate, payload }: typeof Message.Type) => {
  const header = (wanted: string) =>
    payload.headers?.find(({ name }) => name.toLowerCase() === wanted)?.value ?? "";
  const people = {
    from: addressesIn(header("from")),
    to: addressesIn(header("to")),
    cc: addressesIn(header("cc")),
  };
  const parts = partsOf(payload);
  const text = parts.find(
    ({ mimeType, filename = "" }) => mimeType === "text/plain" && filename === "",
  );

  return {
    id,
    snippet,
    labelIds,
    subject: header("subject"),
    date: DateTime.formatIso(DateTime.makeUnsafe(Number(internalDate))),
    sender: people.from[0]?.address ?? "",
    toRecipients: people.to.map(({ address }) => address),
    ccRecipients: people.cc.map(({ address }) => address),
    addressDisplayNames: [...people.from, ...people.to, ...people.cc].flatMap(({ name, address }) =>
      name === "" ? [] : [{ emailAddress: address, displayName: name }],
    ),
    plaintextBody: Buffer.from(text?.body?.data ?? "", "base64url")
      .toString()
      .trim(),
    attachments: parts.flatMap(({ filename = "", mimeType, partId }) =>
      filename === "" ? [] : [{ filename, mimeType, partId, id: `attachment-${partId}` }],
    ),
  };
};

const draftShown = ({ id, message }: typeof Draft.Type) => {
  const { subject, date, toRecipients, ccRecipients, plaintextBody } = shown(message);

  return {
    id,
    messageId: message.id,
    subject,
    date,
    toRecipients,
    ccRecipients,
    plaintextBody,
    viewUrl: `https://mail.google.com/mail/#drafts/${message.id}`,
  };
};

const tools = [
  "search_threads",
  "get_thread",
  "get_message",
  "list_drafts",
  "get_draft",
  "create_draft",
  "update_draft",
  "label_thread",
  "unlabel_thread",
];

export const gmailServer = (googleUrl: string) => (request: IncomingMessage) => {
  const mcp = new McpServer({ name: "gmail", version: "1.0.0" }, { capabilities: { tools: {} } });

  const ask = async <A, I>(
    schema: Schema.Codec<A, I>,
    path: string,
    body?: unknown,
    method = "POST",
  ) => {
    const response = await fetch(`${googleUrl}/gmail/v1/users/me/${path}`, {
      headers: {
        authorization: request.headers.authorization ?? "",
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { method, body: JSON.stringify(body) }),
    });
    const answered: unknown = await response.json();

    if (!response.ok) {
      throw new Error(Schema.decodeUnknownSync(Refused)(answered).error.message);
    }
    return Schema.decodeUnknownSync(schema)(answered);
  };
  const page = ({ query = "", pageSize = 20, pageToken }: typeof Arguments.Type) =>
    new URLSearchParams({
      q: query,
      maxResults: String(pageSize),
      ...(pageToken === undefined ? {} : { pageToken }),
    }).toString();
  const sentIn = async (threadId: string | undefined) =>
    (await ask(Thread, `threads/${threadId}`)).messages.filter(
      ({ labelIds }) => !labelIds?.includes("DRAFT"),
    );
  const written = ({ to, cc, subject, body }: typeof Arguments.Type) => ({
    ...(to === undefined ? {} : { to: to.join(", ") }),
    ...(cc === undefined ? {} : { cc: cc.join(", ") }),
    ...(subject === undefined ? {} : { subject }),
    ...(body === undefined ? {} : { body_text: body }),
  });

  const run = async (name: string, args: typeof Arguments.Type) => {
    switch (name) {
      case "search_threads": {
        const { threads = [], nextPageToken } = await ask(
          Listed,
          `threads?${page({ ...args, query: `${args.query ?? ""} -label:DRAFT` })}`,
        );
        const found = await Promise.all(
          threads.map(async ({ id }) => {
            const messages = await sentIn(id);
            return { id, messageCount: messages.length, messages: messages.slice(-1).map(shown) };
          }),
        );
        return { threads: found, nextPageToken };
      }
      case "get_thread":
        return {
          messages: (await sentIn(args.threadId)).map(shown),
        };
      case "get_message":
        return shown(await ask(Message, `messages/${args.messageId}`));
      case "list_drafts": {
        const { drafts = [], nextPageToken } = await ask(Listed, `drafts?${page(args)}`);
        const found = await Promise.all(drafts.map(({ id }) => ask(Draft, `drafts/${id}`)));
        return { drafts: found.map(draftShown), nextPageToken };
      }
      case "get_draft":
        return draftShown(await ask(Draft, `drafts/${args.draftId}`));
      case "create_draft": {
        const answered =
          args.replyToMessageId === undefined
            ? {}
            : { threadId: (await ask(Message, `messages/${args.replyToMessageId}`)).threadId };
        return draftShown(
          await ask(Draft, "drafts", { message: { ...written(args), ...answered } }),
        );
      }
      case "update_draft": {
        const before = draftShown(await ask(Draft, `drafts/${args.draftId}`));
        const message = {
          to: before.toRecipients.join(", "),
          cc: before.ccRecipients.join(", "),
          subject: before.subject,
          body_text: before.plaintextBody,
          ...written(args),
        };
        return draftShown(await ask(Draft, `drafts/${args.draftId}`, { message }, "PUT"));
      }
      case "label_thread":
      case "unlabel_thread":
        await ask(Schema.Unknown, `threads/${args.threadId}/modify`, {
          [name === "label_thread" ? "addLabelIds" : "removeLabelIds"]: args.labelIds,
        });
        return {};
      default:
        throw new Error(`There's no ${name}.`);
    }
  };

  mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map((name) => ({ name, inputSchema: { type: "object" as const } })),
  }));
  mcp.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const structuredContent = await run(
        params.name,
        Schema.decodeUnknownSync(Arguments)(params.arguments ?? {}),
      );
      return {
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        isError: true,
      };
    }
  });

  return mcp;
};
