import { Effect } from "effect";
import { HttpClientRequest } from "effect/http";

import { EmailFailed } from "#email/services.ts";
import { NotThere } from "./api.ts";
import { askGmail } from "./gmail-api.ts";
import { Body, Message, partsOf } from "./messages.ts";

export const attachmentIn = Effect.fn("google.attachment")(
  function* (account: string, message: string, id: string) {
    const at = `messages/${encodeURIComponent(message)}`;
    const found = yield* askGmail(
      account,
      HttpClientRequest.get(at, { urlParams: { format: "full" } }),
      Message,
    );
    const {
      filename = "",
      mimeType = "",
      body,
    } = partsOf(found).find(({ partId }) => partId === id) ?? {};

    if (body === undefined) {
      return yield* new NotThere();
    }
    const { data } =
      body.attachmentId === undefined
        ? body
        : yield* askGmail(
            account,
            HttpClientRequest.get(`${at}/attachments/${encodeURIComponent(body.attachmentId)}`),
            Body,
          );

    return { name: filename, type: mimeType, contents: data ?? new Uint8Array() };
  },
  Effect.catchTag(
    "NotThere",
    () => new EmailFailed({ message: "That attachment isn't there any more." }),
  ),
);
