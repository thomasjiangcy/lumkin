import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "node:http";

import { Effect, Queue, Schema } from "effect";
import { TestClock } from "effect/testing";

import { downloadTime } from "#files/sources.ts";

export interface Hosted {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly stalls?: boolean;
  readonly tooBig?: boolean;
}

export const startTelegramApi = (token: string, files: Readonly<Record<string, Hosted>>) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const stalls = Effect.runSync(Queue.unbounded<string>());
      const looked: Array<string> = [];
      const fetched: Array<string> = [];

      const server = createServer((request, response) => {
        let text = "";
        request.setEncoding("utf8");
        request.on("data", (chunk: string) => {
          text += chunk;
        });
        request.on("end", () => {
          const path = decodeURIComponent(new URL(request.url ?? "/", "http://telegram").pathname);

          if (request.method === "POST" && path === `/bot${token}/getFile`) {
            const fileId = String(JSON.parse(text).file_id);
            const file = files[fileId];
            looked.push(fileId);
            const refusal =
              file === undefined
                ? "Bad Request: invalid file_id"
                : file.tooBig === true
                  ? "Bad Request: file is too big"
                  : undefined;
            response.writeHead(refusal === undefined ? 200 : 400, {
              "content-type": "application/json",
            });
            response.end(
              JSON.stringify(
                file === undefined || refusal !== undefined
                  ? { ok: false, error_code: 400, description: refusal }
                  : {
                      ok: true,
                      result: {
                        file_id: fileId,
                        file_unique_id: `unique-${fileId}`,
                        file_size: file.bytes.length,
                        file_path: file.path,
                      },
                    },
              ),
            );
            return;
          }
          const hosted = Object.values(files).find(
            (file) => path === `/file/bot${token}/${file.path}`,
          );

          if (request.method === "GET" && hosted !== undefined) {
            fetched.push(hosted.path);
            response.writeHead(200, { "content-type": "application/octet-stream" });
            if (hosted.stalls === true) {
              response.write(hosted.bytes);
              Queue.offerUnsafe(stalls, hosted.path);
              return;
            }
            response.end(hosted.bytes);
            return;
          }
          response.writeHead(404, { "content-type": "application/json" });
          response.end(JSON.stringify({ ok: false, error_code: 404, description: "Not Found" }));
        });
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;

      return {
        url: `http://127.0.0.1:${port}`,
        looked,
        fetched,
        stalls,
        close: () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      };
    }),
    (api) => Effect.promise(api.close),
  );

export const givingUpOnStalls = <A, E, R>(
  { stalls }: { readonly stalls: Queue.Dequeue<string> },
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.raceFirst(
    effect,
    Queue.take(stalls).pipe(Effect.andThen(TestClock.adjust(downloadTime)), Effect.forever),
  );

interface Asked {
  readonly method: string;
  readonly body: Record<string, unknown>;
}

const Body = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const uploaded = async (bytes: Buffer, contentType: string) => {
  const form = await new Response(new Uint8Array(bytes), {
    headers: { "content-type": contentType },
  }).formData();
  const fields: Record<string, unknown> = {};

  for (const [name, value] of form) {
    fields[name] =
      typeof value === "string"
        ? value
        : {
            name: value.name,
            type: value.type,
            text: Buffer.from(await value.arrayBuffer()).toString("latin1"),
          };
  }
  return fields;
};

const kindsOf = (update: unknown) =>
  typeof update === "object" && update !== null ? Object.keys(update) : [];

export const startTelegramBot = (
  token: string,
  firstUsername: string,
  refuses: (asked: Asked) => boolean | "blocked" = () => false,
) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const asked: Array<Asked> = [];
      const members = new Map<string, object>();
      const shown = new Map<string, string>();
      let waiting: Array<{ readonly update_id: number; readonly raw?: unknown }> = [];
      let polling: (() => void) | null = null;
      let username = firstUsername;
      let sent = 100;
      let readsAll = false;
      let miniApp = false;
      let keepsWaiting = false;
      let answersAfter = 0;

      const server = createServer((request, response) => {
        const method = new URL(request.url ?? "/", "http://telegram").pathname.replace(
          `/bot${token}/`,
          "",
        );
        const chunks: Array<Buffer> = [];
        const answer = (result: unknown) => {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ ok: true, result }));
        };

        request.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        request.on("end", async () => {
          const bytes = Buffer.concat(chunks);
          const contentType = request.headers["content-type"] ?? "";
          const body = contentType.startsWith("multipart/form-data")
            ? await uploaded(bytes, contentType)
            : Schema.decodeSync(Body)(bytes.toString());

          if (method === "getUpdates") {
            const { offset } = body;
            const look = () => {
              if (typeof offset === "number") {
                waiting = waiting.filter(({ update_id }) => update_id >= offset);
              }
              const allowed = body["allowed_updates"];
              const wanted = waiting
                .map((update) => update.raw ?? update)
                .filter(
                  (update) =>
                    Array.isArray(allowed) &&
                    kindsOf(update).some((kind) => allowed.includes(kind)),
                );

              if (wanted.length > 0) {
                polling = null;
                answer(wanted);
              }
            };
            polling = look;
            response.on("close", () => {
              if (polling === look) {
                polling = null;
              }
            });
            look();
            return;
          }
          asked.push({ method, body });
          const refused = refuses({ method, body });

          if (refused === "blocked") {
            response.writeHead(403, { "content-type": "application/json" });
            response.end(
              JSON.stringify({
                ok: false,
                error_code: 403,
                description: "Forbidden: bot was blocked by the user",
              }),
            );
            return;
          }
          if (refused) {
            response.writeHead(400, { "content-type": "application/json" });
            response.end(
              JSON.stringify({
                ok: false,
                error_code: 400,
                description: "Bad Request: message to be replied not found",
              }),
            );
            return;
          }
          if (method === "deleteWebhook" && body["drop_pending_updates"] === true) {
            waiting = [];
          }
          if (method === "setMySettings") {
            readsAll = body["can_read_all_group_messages"] === true;
            answer(true);
            return;
          }
          if (method === "getChatMember") {
            if (keepsWaiting) {
              return;
            }
            answer(
              members.get(`${String(body["chat_id"])} ${String(body["user_id"])}`) ?? {
                status: "left",
              },
            );
            return;
          }
          if (/^send(?!ChatAction)/.test(method)) {
            sent += 1;
          }
          if (method === "sendMessage" || method === "editMessageText") {
            const { message_id: id = sent, chat_id: chat, text, reply_markup: buttons } = body;
            const looks = JSON.stringify({ text, buttons });

            if (
              method === "editMessageText" &&
              shown.get(`${String(chat)} ${String(id)}`) === looks
            ) {
              response.writeHead(400, { "content-type": "application/json" });
              response.end(
                JSON.stringify({
                  ok: false,
                  error_code: 400,
                  description:
                    "Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message",
                }),
              );
              return;
            }
            shown.set(`${String(chat)} ${String(id)}`, looks);
          }
          if (method === "sendMessage" && answersAfter > 0) {
            await wait(answersAfter);
          }
          answer(
            method === "getMe"
              ? { username, can_read_all_group_messages: readsAll, has_main_web_app: miniApp }
              : {
                  message_id: sent,
                  ...(method === "sendPoll" ? { poll: { id: `poll-${sent}` } } : {}),
                },
          );
        });
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;

      return {
        url: `http://127.0.0.1:${port}`,
        asked,
        lastSent: () => sent,
        isPolled: () => polling !== null,
        enablesMiniApp: () => {
          miniApp = true;
        },
        answersMessagesAfter: (milliseconds: number) => {
          answersAfter = milliseconds;
        },
        saysNothingOfMembers: () => {
          keepsWaiting = true;
        },
        becomesIn: (chat: number, account: number, membership: object) => {
          members.set(`${chat} ${account}`, membership);
        },
        becomes: (next: string) => {
          username = next;
          sent = 100;
        },
        receive: (update: { readonly update_id: number; readonly raw?: unknown }) => {
          waiting.push(update);
          polling?.();
        },
        close: () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      };
    }),
    (api) => Effect.promise(api.close),
  );
