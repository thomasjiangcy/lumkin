import { createHash } from "node:crypto";

import type { DecryptedMessageAddon, WAMessage, WASocket } from "baileys";
import { Option, Schema } from "effect";

import type { Responded } from "#external/channel.ts";

export interface Answer {
  readonly message: WAMessage;
  readonly to: string;
  readonly response: Responded;
}

export const optionKey = (option: string) => createHash("sha256").update(option).digest("hex");

const attends = { 1: "going", 2: "not-going", 3: "maybe" } as const;

const Attending = Schema.Struct({
  response: Schema.Literals([1, 2, 3]),
  extraGuestCount: Schema.optionalKey(Schema.NullOr(Schema.Int)),
});

const respondedIn = (answer: DecryptedMessageAddon): Responded | undefined => {
  if (answer.kind === "pollVote") {
    const { selectedOptions } = answer.message;

    return {
      kind: "votes",
      options: (selectedOptions ?? []).map((option) => Buffer.from(option).toString("hex")),
    };
  }
  if (answer.kind !== "eventResponse") {
    return undefined;
  }
  return Option.getOrUndefined(
    Option.map(Schema.decodeUnknownOption(Attending)(answer.message), (attending) => ({
      kind: "attendance",
      attends: attends[attending.response],
      guests: attending.extraGuestCount ?? 0,
    })),
  );
};

const answers = new Set(["pollVote", "eventResponse"]);

export const answersIn = async (
  { decryptMessageAddon, getMessageAddonKind, makeAddonParentLookup }: typeof import("baileys"),
  { authState, messageSecretStore, signalRepository }: WASocket,
  getMessage: Parameters<typeof makeAddonParentLookup>[0],
  messages: ReadonlyArray<WAMessage>,
): Promise<ReadonlyArray<Answer>> => {
  const { me } = authState.creds;

  if (me === undefined) {
    return [];
  }
  const found = await Promise.all(
    messages
      .filter(({ message }) => answers.has(getMessageAddonKind(message) ?? ""))
      .map(async (message) => {
        const answer = await decryptMessageAddon(message, {
          me,
          getParent: makeAddonParentLookup(getMessage),
          getStoredParent: (key) => messageSecretStore.get(key),
          lidMapping: signalRepository.lidMapping,
        });
        const response = answer.ok ? respondedIn(answer) : undefined;
        const to = answer.targetKey?.id;

        return response === undefined || !to ? [] : [{ message, to, response }];
      }),
  );

  return found.flat();
};
