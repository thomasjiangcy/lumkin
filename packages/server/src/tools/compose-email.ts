import { Effect, Schema } from "effect";

import { whose, writingFrom } from "#email/tools.ts";
import { hold } from "#held/actions.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const Address = Schema.String.check(
  Schema.isPattern(/^[^\s@<>,;"]+@[^\s@<>,;"]+$/u, {
    message: "Write a plain address, like ana@example.com",
  }),
);

const heldResult = (id: string) =>
  `Showed the owner this email on a card with a Send button. It isn't sent yet. The card's id is ${id}. The card shows all of it, so don't repeat it, only say what they might want to check. If they want it changed, call this again with replaces. If they tell you to send it, call thread__send_card. They may also press Send or discard it themselves, and you hear how it ended as a message.`;

export const composeEmail = makeTool({
  name: "email__compose",
  description:
    "Writes an email and shows it to the owner on a card in this thread, for them to send, change or discard. Use it whenever they want to send an email or a reply. It never sends anything itself. Use email.create_draft in a script only when they ask for a draft in their own email app. For a reply, give reply_to and the same subject.",
  parameters: Schema.Struct({
    to: Schema.NonEmptyArray(Address),
    cc: Schema.optionalKey(Schema.Array(Address)),
    bcc: Schema.optionalKey(Schema.Array(Address)),
    subject: Schema.String,
    text: Schema.String.annotate({ description: "Plain text, not Markdown" }),
    ...whose,
    replaces: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "The id of the card this is a changed version of, so only this one can be sent",
      }),
    ),
  }),
  replay: "safe",
  run: ({ to, cc = [], bcc = [], subject, text: written, replaces, ...from }, context) =>
    Effect.gen(function* () {
      const { account, replyTo = null } = yield* writingFrom(from);
      const id = yield* hold(
        context,
        { kind: "email", account, to, cc, bcc, subject, text: written, replyTo },
        replaces,
      );

      return { content: text(heldResult(id)), held: id };
    }).pipe(
      Effect.catchTags({
        EmailFailed: ({ message }) => Effect.fail(new ToolFailed({ message })),
        CannotReplace: () =>
          Effect.fail(
            new ToolFailed({
              message:
                "That card can't be replaced: it was already sent, discarded or replaced, or it isn't in this thread.",
            }),
          ),
        SqlError: Effect.die,
        SchemaError: Effect.die,
      }),
    ),
});
