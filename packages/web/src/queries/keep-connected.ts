import { Schedule, Stream } from "effect";

const sooner = Schedule.min([Schedule.exponential("100 millis"), Schedule.spaced("2 seconds")]);

export const keepConnected = <A, R>(
  stream: Stream.Stream<A, never, R>,
): Stream.Stream<A, never, R> =>
  stream.pipe(Stream.concat(Stream.fail("ended")), Stream.retry(sooner), Stream.orDie);
