import { repliedStops, turnFinished } from "@lumkin/api/events.ts";
import { needsModel } from "./queue-kinds.ts";

const stops = repliedStops.map((stop) => `'${stop}'`).join();

export const isReply = `(events.type = 'model-responded' and events.data ->> 'stopReason' in (${stops}))`;

export const hasFailed = `(events.type = 'run-failed'
  or (events.type = '${turnFinished}' and events.data ->> 'reason' = 'failed'))`;

export const isDeleted = (event: string) => `exists (
  select 1 from events as deletion
  where deletion.type = 'deleted' and deletion.thread_id = ${event}.thread_id
    and deletion.data ->> 'queueId'
      in (${event}.data ->> 'queueId', ${event}.data ->> 'corrects')
)`;

export const isPreamble = `(events.type = 'model-responded'
  and events.data ->> 'stopReason' = 'toolUse'
  and exists (select 1 from json_each(events.data, '$.content') as part
    where part.value ->> 'type' = 'text' and trim(part.value ->> 'text') <> ''))`;

export const isWorking = (thread: string) => `(
  exists (select 1 from queue where queue.thread_id = ${thread} and ${needsModel})
  or coalesce(
    (select type from events where events.thread_id = ${thread} order by seq desc limit 1)
      <> '${turnFinished}',
    (select handed_off from threads as started where started.id = ${thread})
  )
)`;
