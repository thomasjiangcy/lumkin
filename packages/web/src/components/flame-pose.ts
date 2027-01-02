export const atRest = {
  sways: [
    { lean: 0.38, seconds: 5.6 },
    { lean: 0.14, seconds: 3.7 },
  ],
  breath: { height: 0.014, seconds: 3.4 },
  repeats: 17,
  blinks: [2.1, 5.9, 6.25, 10.4, 14.8],
  blink: 0.18,
  glances: [
    { at: 3.4, lasts: 1.3, x: 0.85, y: 0 },
    { at: 8, lasts: 1.5, x: -0.85, y: 0 },
    { at: 12, lasts: 1, x: 0.4, y: 0.55 },
  ],
  turn: 0.25,
  watches: 2,
} as const;

export const looks = {
  watching: { x: 0.35, y: 0.8, seconds: 3 },
  thinking: { x: 0.55, y: -0.75, seconds: 4.8 },
} as const;

const wave = (time: number, seconds: number) => Math.sin((time / seconds) * 2 * Math.PI);

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

const eased = (amount: number) => {
  const within = Math.min(1, Math.max(0, amount));

  return within * within * (3 - 2 * within);
};

const sum = (values: ReadonlyArray<number>) => values.reduce((total, value) => total + value, 0);

export const poseAt = (
  time: number,
  { working, watching, sway }: { working: number; watching: number; sway: number },
) => {
  const moment = time % atRest.repeats;
  const breath = wave(time, atRest.breath.seconds);
  const glances = atRest.glances.map(({ at, lasts, x, y }) => {
    const turned =
      eased((moment - at) / atRest.turn) * (1 - eased((moment - at - lasts) / atRest.turn));

    return { x: x * turned, y: y * turned };
  });
  const gaze = (side: "x" | "y") => {
    const towards = ({ x, y, seconds }: { x: number; y: number; seconds: number }) =>
      side === "x" ? x * wave(time, seconds) : y;
    const free = sum(glances.map((glance) => glance[side]));

    return mix(mix(free, towards(looks.watching), watching), towards(looks.thinking), working);
  };
  const shut = atRest.blinks.map((at) =>
    moment < at || moment > at + atRest.blink
      ? 0
      : Math.sin(((moment - at) / atRest.blink) * Math.PI),
  );

  return {
    lean: mix(
      sum(atRest.sways.map(({ lean, seconds }) => lean * wave(time, seconds))),
      -wave(time, sway),
      working,
    ),
    breath: atRest.breath.height * breath * (1 - working),
    glow: mix(
      1 - 0.05 * (1 + breath),
      1 - 0.14 * (1 - Math.cos((time / sway) * 2 * Math.PI)),
      working,
    ),
    open: 1 - 0.9 * Math.max(...shut),
    gaze: { x: gaze("x"), y: gaze("y") },
  };
};
