import { Context, Effect } from "effect";

export type GroupChat = { readonly provider: string; readonly externalId: string };

export const GroupMembers = Context.Reference<{
  readonly has: (group: GroupChat, account: string) => Effect.Effect<boolean>;
}>("lumkin/external/GroupMembers", {
  defaultValue: () => ({ has: () => Effect.succeed(false) }),
});
