import { Effect, Option } from "effect";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { McpFailed, type Server } from "#mcp/servers.ts";

export const mailbox = Effect.fnUntraced(function* (account: string) {
  const google = yield* Google;
  const { urls } = yield* GoogleSetup;

  return {
    name: "gmail",
    url: urls.gmail,
    signIn: {
      account,
      token: google.token(account).pipe(
        Effect.mapError(
          () => new McpFailed({ message: "Couldn't sign in to that Google account." }),
        ),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.fail(
                new McpFailed({
                  message:
                    "Google no longer lets Lumkin into that account. The owner can sign in again with settings__connect.",
                }),
              ),
            onSome: Effect.succeed,
          }),
        ),
      ),
    },
  } satisfies Server;
});
