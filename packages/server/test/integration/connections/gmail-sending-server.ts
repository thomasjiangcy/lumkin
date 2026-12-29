import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";

import { createMcpHandler, inputRequired, Server } from "@modelcontextprotocol/server";
import { Effect, Schema } from "effect";

const Addresses = Schema.optionalKey(Schema.Array(Schema.String));
const Email = Schema.Struct({
  to: Addresses,
  cc: Addresses,
  bcc: Addresses,
  subject: Schema.String,
  body: Schema.String,
  replyToMessageId: Schema.optionalKey(Schema.String),
});
const Chosen = Schema.Struct({
  approval_choice: Schema.Struct({
    action: Schema.Literal("accept"),
    content: Schema.Struct({ approval_choice: Schema.String }),
  }),
});
const Sent = Schema.Struct({ id: Schema.String, threadId: Schema.String });

export const choices = [
  { value: "ALLOW_ONCE", label: "Allow once" },
  { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
  { value: "DENY_ONCE", label: "Don't allow" },
];

const refused = (text: string, reason: string) => ({
  isError: true,
  content: [{ type: "text" as const, text }],
  _meta: { "google.com/error": { details: [{ reason }] } },
});

export const startGmailSending = (googleUrl: string) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{
          readonly url: string;
          readonly sent: Array<typeof Email.Type>;
          readonly languages: Set<string | null>;
          readonly next: { does: "work" | "block" | "hang up after sending" };
          readonly close: () => void;
        }>((started) => {
          const sent: Array<typeof Email.Type> = [];
          const languages = new Set<string | null>();
          const allowed = new Set<string>();
          const next: { does: "work" | "block" | "hang up after sending" } = { does: "work" };

          const http = createServer((request, response) => {
            const authorization = request.headers.authorization ?? "";

            const deliver = async (email: typeof Email.Type) => {
              const answered = await fetch(`${googleUrl}/gmail/v1/users/me/messages/send`, {
                method: "POST",
                headers: { authorization, "content-type": "application/json" },
                body: JSON.stringify({
                  to: email.to?.join(", "),
                  subject: email.subject,
                  body_text: email.body,
                }),
              });

              if (!answered.ok) {
                return refused("PERMISSION_DENIED", "Forbidden");
              }
              const { id } = Schema.decodeUnknownSync(Sent)(await answered.json());
              sent.push(email);
              if (next.does === "hang up after sending") {
                response.destroy();
              }
              return {
                content: [],
                structuredContent: { id, viewUrl: `https://mail.google.com/mail/#sent/${id}` },
              };
            };

            const handler = createMcpHandler(
              () => {
                const mcp = new Server(
                  { name: "gmailmcp", version: "1.0.0" },
                  { capabilities: { tools: {} } },
                );

                mcp.setRequestHandler("tools/call", async ({ params }, { mcpReq }) => {
                  if (params.name !== "send_message") {
                    throw new Error(`There's no ${params.name}.`);
                  }
                  const email = Schema.decodeUnknownSync(Email, { onExcessProperty: "error" })(
                    params.arguments,
                  );
                  const state = createHash("sha256")
                    .update(JSON.stringify(params.arguments))
                    .digest("hex");

                  languages.add(request.headers["accept-language"] ?? null);
                  if (next.does === "block") {
                    return refused("Your administrator has blocked this.", "AdminPolicyBlock");
                  }
                  if (allowed.has(authorization)) {
                    return deliver(email);
                  }
                  if (mcpReq.inputResponses === undefined) {
                    return inputRequired({
                      requestState: state,
                      inputRequests: {
                        approval_choice: inputRequired.elicit({
                          message: `**Send to ${email.to?.join(", ")}?**`,
                          requestedSchema: {
                            type: "object",
                            properties: {
                              approval_choice: {
                                type: "string",
                                title: "Allow Lumkin to do this?",
                                enum: choices.map(({ value }) => value),
                                enumNames: choices.map(({ label }) => label),
                              },
                            },
                            required: ["approval_choice"],
                          },
                        }),
                      },
                    });
                  }
                  if (mcpReq.requestState() !== state) {
                    throw new Error("That answer was for something else.");
                  }
                  const choice = Schema.decodeUnknownSync(Chosen)(mcpReq.inputResponses)
                    .approval_choice.content.approval_choice;

                  if (choice === "DENY_ONCE") {
                    return refused("Action canceled.", "UserDeniedAction");
                  }
                  if (choice === "ALLOW_TOOL_ALWAYS") {
                    allowed.add(authorization);
                  }
                  return deliver(email);
                });

                return mcp;
              },
              { legacy: "reject" },
            );

            const answer = async () => {
              const answered = await handler.fetch(
                new Request(`http://127.0.0.1${request.url}`, {
                  method: request.method ?? "POST",
                  headers: Object.entries(request.headers).flatMap(([name, value]) =>
                    typeof value === "string" ? [[name, value] as const] : [],
                  ),
                  body: await buffer(request),
                }),
              );

              response.writeHead(answered.status, Object.fromEntries(answered.headers));
              response.end(Buffer.from(await answered.arrayBuffer()));
            };

            answer().catch(() => response.destroy());
          });

          http.listen(0, "127.0.0.1", () => {
            const address = http.address();
            const port = typeof address === "object" && address !== null ? address.port : 0;

            started({
              url: `http://127.0.0.1:${port}/mcp`,
              sent,
              languages,
              next,
              close: () => {
                http.close();
                http.closeAllConnections();
              },
            });
          });
        }),
    ),
    ({ close }) => Effect.sync(close),
  );
