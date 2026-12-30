export const isInput = `queue.kind in ('message', 'automation', 'nook-request')`;

export const needsModel = `(queue.kind not in ('notice', 'automation-failed')
  and queue.data ->> 'quiet' is null)`;
