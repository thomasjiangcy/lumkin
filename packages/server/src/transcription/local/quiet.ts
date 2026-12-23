export const quietest = (samples: Float32Array, last: number, window: number) => {
  const first = Math.max(0, samples.length - last);
  const loudness = (at: number) => (samples[at] ?? 0) ** 2;
  let sum = 0;

  for (let at = first; at < first + window; at++) {
    sum += loudness(at);
  }
  let least = sum;
  let from = first;

  for (let at = first + window; at < samples.length; at++) {
    sum += loudness(at) - loudness(at - window);

    if (sum < least) {
      least = sum;
      from = at - window + 1;
    }
  }

  return from + Math.floor(window / 2);
};
