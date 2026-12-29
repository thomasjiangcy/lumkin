import type { SocketConfig } from "baileys";
import { Effect } from "effect";

const nothing = () => undefined;

export const quietLogger = (log: (effect: Effect.Effect<void>) => void): SocketConfig["logger"] => {
  const warn = (_: unknown, message?: string) => {
    if (message !== undefined) {
      log(Effect.logWarning(`WhatsApp: ${message}`));
    }
  };
  const logger: SocketConfig["logger"] = {
    level: "warn",
    child: () => logger,
    trace: nothing,
    debug: nothing,
    info: nothing,
    warn,
    error: warn,
  };

  return logger;
};
