import type { Connection } from "@lumkin/api";
import type {
  ModelProvider,
  TranscriptionProblem,
  TranscriptionService,
} from "@lumkin/api/providers.ts";

import { words } from "#words.ts";
import { connectionNames, transcriptionServices } from "./providers.ts";

type Problem =
  | { readonly kind: "model"; readonly provider: typeof ModelProvider.Type }
  | { readonly kind: "telegram"; readonly account: string }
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
    case "transcription": {
      const { provider, problem } = connection;

      return provider === "local" || problem === null
        ? null
        : { kind: "transcription", provider, problem };
    }
    case "search":
    case "browser":
    case "google":
      return null;
  }
};

export const problemTitle = (problem: Problem) => {
  switch (problem.kind) {
    case "model":
      return words.reconnectDisconnected({ name: connectionNames[problem.provider] });
    case "telegram":
      return words.reconnectDisconnected({ name: `@${problem.account}` });
    case "transcription": {
      const { name } = transcriptionServices[problem.provider];

      return problem.problem === "account"
        ? words.reconnectNeedsAttention({ name })
        : words.reconnectDisconnected({ name });
    }
  }
};
