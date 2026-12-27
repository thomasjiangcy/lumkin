import type { Disconnecting, ModelSwitch } from "@lumkin/api";

import type { Words } from "./en.ts";
import { connectionName, onPlan, servicesIn } from "./services.ts";

export const switchQuestion = (words: Words, { provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? words.switchModelToYours({ name: connectionName(words, provider) })
    : name === ""
      ? words.switchModelToOwnModel({ name: connectionName(words, provider) })
      : words.switchModelTo({ name });

export const disconnectQuestion = (words: Words, from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return words.disconnectTitle({ name: from.account });
    case "model": {
      const service = servicesIn(words)[from.provider];

      return onPlan.has(from.provider)
        ? words.disconnectPlan({ service })
        : words.disconnectKey({ service });
    }
    case "search":
      return words.disconnectTitle({ name: words.servicesSearch });
    case "transcription":
      return words.disconnectTranscription;
    case "telegram":
      return words.disconnectTitle({ name: `@${from.account}` });
    case "machine":
      return words.disconnectMachine({ name: from.name });
  }
};
