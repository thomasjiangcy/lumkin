import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Poll } from "@lumkin/api/events.ts";
import { personFor } from "#people.ts";
import { groupChatOf } from "#thread/kind.ts";
import {
  type Asked,
  type Channel,
  Channels,
  connectedNow,
  readSaved,
  type Responded,
  type Sender,
} from "./channel.ts";
import { quoted, askedSaid } from "./described.ts";

const Votes = Schema.Struct({
  kind: Schema.Literal("votes"),
  options: Schema.Array(Schema.String),
});

const Attendance = Schema.Struct({
  kind: Schema.Literal("attendance"),
  attends: Schema.Literals(["going", "maybe", "not-going"]),
  guests: Schema.Int,
});

const Answers = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ name: Schema.String, response: Schema.Union([Votes, Attendance]) })),
);

type Answer = (typeof Answers.Type)[number];

const PollSent = Schema.fromJsonString(Poll);

const Question = Schema.Struct({
  payload: Schema.NullOr(Schema.String),
  poll: Schema.NullOr(PollSent),
});

const askedIn = (
  channel: Pick<Channel, "read"> | undefined,
  { payload, poll }: typeof Question.Type,
): Asked | undefined => {
  if (poll !== null) {
    return { kind: "poll", ...poll };
  }
  return channel === undefined || payload === null
    ? undefined
    : Option.getOrUndefined(readSaved(channel, payload))?.enclosed?.asked;
};

const addedLater = "an option added later";

export const answered = Effect.fn("external.answered")(function* (
  channel: Channel,
  externalThreadId: string,
  externalId: string,
  by: Omit<Sender, "is">,
  response: Exclude<Responded, { readonly kind: "reaction" }>,
  at?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ seq: Schema.Int, ...Question.fields }),
    execute: (id) => sql`
      select messages.seq, messages.payload, events.data -> 'poll' as poll
      from external_messages messages left join events on events.id = messages.event_id
      where messages.external_thread_id = ${externalThreadId} and messages.external_id = ${id}
    `,
  });
  const question = yield* find(externalId);

  if (Option.isNone(question)) {
    return;
  }
  const asked = askedIn(channel, question.value);

  if (asked?.kind !== (response.kind === "votes" ? "poll" : "event")) {
    return;
  }
  const keys = asked.kind === "poll" ? asked.options.map(channel.optionKey) : [];
  const named = (key: string) =>
    (asked.kind === "poll" ? asked.options[keys.indexOf(key)] : undefined) ?? addedLater;

  yield* sql`
    insert into external_responses ${sql.insert({
      seq: question.value.seq,
      person_id: yield* personFor(channel.provider, by.id, by.name),
      response: JSON.stringify(
        response.kind === "votes"
          ? { ...response, options: response.options.map(named) }
          : response,
      ),
      responded_at: at ?? (yield* Clock.currentTimeMillis),
    })} on conflict (seq, person_id) do update
      set response = excluded.response, responded_at = excluded.responded_at
      where excluded.responded_at >= responded_at
  `;
});

const people = (names: ReadonlyArray<string>) =>
  names.length === 0 ? "nobody" : `${names.length} (${names.map(quoted).join(", ")})`;

const votesSaid = (options: ReadonlyArray<string>, answers: ReadonlyArray<Answer>) => {
  const votedFor = (option: string) =>
    answers.flatMap(({ name, response }) =>
      response.kind === "votes" && response.options.includes(option) ? [name] : [],
    );
  const others = votedFor(addedLater);

  return [
    ...options.map((option) => `- ${quoted(option)}: ${people(votedFor(option))}`),
    ...(others.length === 0 ? [] : [`- ${addedLater}: ${people(others)}`]),
  ];
};

const attendances = [
  ["going", "Going"],
  ["maybe", "Maybe"],
  ["not-going", "Not going"],
] as const;

const withGuests = (guests: number) =>
  guests === 0 ? "" : `, bringing ${guests} more ${guests === 1 ? "person" : "people"}`;

const attendanceSaid = (answers: ReadonlyArray<Answer>) =>
  attendances.map(([attends, label]) => {
    const them = answers.flatMap(({ name, response }) =>
      response.kind === "attendance" && response.attends === attends
        ? [`${quoted(name)}${withGuests(response.guests)}`]
        : [],
    );

    return `- ${label}: ${them.length === 0 ? "nobody" : them.join("; ")}`;
  });

const latest = 10;

export const answersHere = Effect.fn("external.answersHere")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const group = yield* groupChatOf(threadId);
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({
      provider: Schema.String,
      ...Question.fields,
      answers: Answers,
    }),
    execute: () => sql`
      select external_threads.provider, messages.payload, events.data -> 'poll' as poll,
        (select coalesce(json_group_array(json_object('name', name, 'response', json(response))
            order by responded_at, name), '[]')
          from (select responses.*, coalesce((select name from identities
              where identities.person_id = responses.person_id
                and identities.provider = external_threads.provider
              order by created_at desc, id limit 1), 'unknown') as name
            from external_responses responses where responses.seq = messages.seq)) as answers
      from external_messages messages
      join external_threads on external_threads.id = messages.external_thread_id
      left join events on events.id = messages.event_id
      where ${
        group === undefined
          ? sql`external_threads.thread_id = ${threadId}`
          : sql`external_threads.provider = ${group.provider}
              and external_threads.external_id = ${group.externalId}`
      } and (events.data -> 'poll' is not null
        or exists (select 1 from external_responses where external_responses.seq = messages.seq))
      order by messages.seq desc limit ${latest}
    `,
  });
  const questions = yield* find(undefined);
  const channels = yield* connectedNow(yield* Channels);
  const said = questions.flatMap(({ provider, answers, ...question }) => {
    const channel = channels.find((each) => each.provider === provider);
    const asked = askedIn(channel, question);

    return asked === undefined
      ? []
      : [
          [
            `${question.poll === null ? "Someone sent" : "You sent"} ${askedSaid(asked)}`,
            ...(asked.kind === "poll"
              ? votesSaid(asked.options, answers)
              : attendanceSaid(answers)),
          ].join("\n"),
        ];
  });

  return { said: said.toReversed(), unreadable: questions.length - said.length };
});
