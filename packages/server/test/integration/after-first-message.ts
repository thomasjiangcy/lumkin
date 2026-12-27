export const afterFirstMessage = <E extends { readonly type: string }>(events: ReadonlyArray<E>) =>
  events[0]?.type === "sent" ? events.slice(2) : events;
