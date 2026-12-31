import { createServer } from "node:net";

import { Effect } from "effect";

export const listen = Effect.callback<never, Error>((resume) => {
  const server = createServer();

  process.once("disconnect", () => process.exit(0));
  server.once("error", (error) => resume(Effect.fail(error)));
  server.listen(443, "127.0.0.1", () => process.send?.("listening", server));
});
