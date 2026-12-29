import {
  Client,
  ProtocolError,
  SdkHttpError,
  StreamableHTTPClientTransport,
  withInputRequired,
} from "@modelcontextprotocol/client";
import { Data, Effect, Option, Redacted, Schema } from "effect";

import type { EmailToSend } from "@lumkin/api/held.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import type { Answered } from "#email/services.ts";
import type { Outcome } from "#held/actions.ts";
import { readSettings } from "#settings.ts";
import { version } from "#version.ts";
import { mailbox } from "./mailbox.ts";

const protocol = "2026-07-28";
const internalError = -32603;

const Result = Schema.Struct({
  isError: Schema.optionalKey(Schema.Boolean),
  content: Schema.Array(
    Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
  ),
  structuredContent: Schema.optionalKey(Schema.Unknown),
  _meta: Schema.optionalKey(Schema.Unknown),
});

const SentMessage = Schema.Struct({ viewUrl: Schema.optionalKey(Schema.String) });

const Choices = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  enum: Schema.NonEmptyArray(Schema.String),
  enumNames: Schema.optionalKey(Schema.Array(Schema.String)),
});

const Asked = Schema.Struct({
  requestState: Schema.optionalKey(Schema.String),
  inputRequests: Schema.Record(
    Schema.String,
    Schema.Struct({
      params: Schema.Struct({
        message: Schema.String,
        requestedSchema: Schema.Struct({ properties: Schema.Record(Schema.String, Choices) }),
      }),
    }),
  ),
});

const Resume = Schema.fromJsonString(
  Schema.Struct({
    state: Schema.optionalKey(Schema.String),
    request: Schema.String,
    field: Schema.String,
  }),
);

const Denied = Schema.Struct({
  "google.com/error": Schema.Struct({
    details: Schema.Array(Schema.Struct({ reason: Schema.optionalKey(Schema.String) })),
  }),
});

class NoAnswer extends Data.TaggedError("NoAnswer")<{
  readonly state: "failed" | "unsure";
  readonly problem: string;
}> {}

const failed = (problem: string): Outcome => ({ state: "failed", problem });

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const surelyNotSent = (error: unknown) =>
  (error instanceof ProtocolError && error.code !== internalError) ||
  (error instanceof SdkHttpError && error.status !== undefined && error.status < 500);

const questionIn = (asked: unknown): Outcome => {
  const { requestState, inputRequests } = Schema.decodeUnknownSync(Asked)(asked);
  const [request, ...others] = Object.entries(inputRequests);
  const [field, ...more] = Object.entries(request?.[1].params.requestedSchema.properties ?? {});

  if (request === undefined || field === undefined || others.length > 0 || more.length > 0) {
    throw new Error("Gmail asked for more than one thing.");
  }
  const [name, { title = "", enum: values, enumNames = [] }] = field;

  return {
    state: "asked",
    question: {
      message: request[1].params.message,
      title,
      choices: values.map((value, index) => ({ value, label: enumNames[index] ?? value })),
      resume: Schema.encodeSync(Resume)({
        ...(requestState === undefined ? {} : { state: requestState }),
        request: request[0],
        field: name,
      }),
    },
  };
};

const answering = (answered: Answered | undefined) => {
  if (answered === undefined) {
    return {};
  }
  const { state, request, field } = Schema.decodeSync(Resume)(answered.resume);

  return {
    ...(state === undefined ? {} : { requestState: state }),
    inputResponses: {
      [request]: { action: "accept", content: { [field]: answered.choice } },
    },
  };
};

const wasDenied = (meta: unknown) =>
  Option.exists(Schema.decodeUnknownOption(Denied)(meta), (error) =>
    error["google.com/error"].details.some(({ reason }) => reason === "UserDeniedAction"),
  );

const outcomeOf = ({ isError, content, structuredContent, _meta }: typeof Result.Type): Outcome =>
  isError !== true
    ? {
        state: "done",
        link: Option.getOrUndefined(Schema.decodeUnknownOption(SentMessage)(structuredContent))
          ?.viewUrl,
      }
    : wasDenied(_meta)
      ? { state: "dropped" }
      : failed(content.map(({ text = "" }) => text).join(""));

const toArguments = ({ to, cc, bcc, subject, text, replyTo }: typeof EmailToSend.Type) => ({
  to,
  ...(cc.length === 0 ? {} : { cc }),
  ...(bcc.length === 0 ? {} : { bcc }),
  subject,
  body: text,
  ...(replyTo === null ? {} : { replyToMessageId: replyTo }),
});

export const sendEmail = Effect.fn("gmail.send")(
  function* (email: typeof EmailToSend.Type, answered: Answered | undefined) {
    const { urls } = yield* GoogleSetup;
    const { signIn } = yield* mailbox(email.account);
    const token = yield* signIn.token;
    const { "locale.language": language } = yield* Effect.orDie(readSettings());

    const client = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new Client(
            { name: "lumkin", version },
            {
              capabilities: { elicitation: { form: {} } },
              versionNegotiation: { mode: { pin: protocol } },
              inputRequired: { autoFulfill: false },
            },
          ),
      ),
      (client) => Effect.promise(() => client.close()),
    );
    const transport = new StreamableHTTPClientTransport(new URL(urls.gmailSending), {
      requestInit: {
        headers: {
          authorization: `Bearer ${Redacted.value(token)}`,
          "accept-language": language,
        },
      },
    });

    yield* Effect.tryPromise(() => client.connect(transport));

    return yield* Effect.tryPromise({
      try: async (signal) => {
        const result = await client.request(
          {
            method: "tools/call",
            params: {
              name: "send_message",
              arguments: toArguments(email),
              ...answering(answered),
            },
          },
          withInputRequired(Schema.toStandardSchemaV1(Result)),
          { allowInputRequired: true, signal },
        );

        return "resultType" in result ? questionIn(result) : outcomeOf(result);
      },
      catch: (error) =>
        new NoAnswer({
          state: surelyNotSent(error) ? "failed" : "unsure",
          problem: messageOf(error),
        }),
    });
  },
  Effect.scoped,
  Effect.catchTags({
    NoAnswer: ({ state, problem }) => Effect.succeed<Outcome>({ state, problem }),
    McpFailed: ({ message }) => Effect.succeed(failed(message)),
    UnknownError: () => Effect.succeed(failed("Couldn't reach Gmail.")),
  }),
);
