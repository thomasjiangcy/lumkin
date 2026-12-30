import type { Connection } from "@lumkin/api";
import type { WhatsAppProblem } from "@lumkin/api/connections/whatsapp.ts";
import type {
  ModelProvider,
  TranscriptionProblem,
  TranscriptionService,
} from "@lumkin/api/providers.ts";

import { words } from "#words.ts";
import { connectionNames, transcriptionServices } from "./providers.ts";

type Problem =
  | { readonly kind: "model"; readonly provider: typeof ModelProvider.Type }
  | { readonly kind: "telegram" | "google"; readonly account: string }
  | { readonly kind: "whatsapp"; readonly problem: typeof WhatsAppProblem.Type }
  | {
      readonly kind: "transcription";
      readonly provider: typeof TranscriptionService.Type;
      readonly problem: typeof TranscriptionProblem.Type;
    };

export const problemOf = (connection: typeof Connection.Type): Problem | null => {
  switch (connection.kind) {
    case "model":
      return connection.refused ? { kind: "model", provider: connection.provider } : null;
    case "telegram":
      return connection.refused ? { kind: "telegram", account: connection.account } : null;
    case "google":
      return connection.refused ? { kind: "google", account: connection.account } : null;
    case "whatsapp":
      return connection.problem === null ? null : { kind: "whatsapp", problem: connection.problem };
    case "transcription": {
      const { provider, problem } = connection;

      return provider === "local" || problem === null
        ? null
        : { kind: "transcription", provider, problem };
    }
    case "search":
    case "browser":
      return null;
  }
};

export const problemTitle = (problem: Problem) => {
  switch (problem.kind) {
    case "model":
      return words.reconnectDisconnected({ name: connectionNames[problem.provider] });
    case "telegram":
      return words.reconnectDisconnected({ name: `@${problem.account}` });
    case "google":
      return words.reconnectDisconnected({ name: problem.account });
    case "whatsapp":
      return words.reconnectDisconnected({ name: words.servicesWhatsapp });
    case "transcription": {
      const { name } = transcriptionServices[problem.provider];

      return problem.problem === "account"
        ? words.reconnectNeedsAttention({ name })
        : words.reconnectDisconnected({ name });
    }
  }
};
