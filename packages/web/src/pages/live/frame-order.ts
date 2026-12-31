type Frame<Picture> = {
  needs: number;
  readonly parts: Array<{ readonly band: number; readonly picture: Picture }>;
};

export const frameOrder = <Picture>() => {
  let bandsOnScreen = 0;
  let wasDecoding = false;
  const shown = new Set<number>();
  const frames = new Map<number, Frame<Picture>>();

  return {
    clear: (bands = bandsOnScreen) => {
      const left = [...frames.values()].flatMap(({ parts }) => parts);

      bandsOnScreen = bands;
      shown.clear();
      frames.clear();

      return left.map(({ picture }) => picture);
    },
    expect: (frame: number, bands: number) => {
      if (!frames.has(frame)) {
        frames.set(frame, { needs: bands, parts: [] });
      }
    },
    passOver: (frame: number) => {
      const waiting = frames.get(frame);

      if (waiting !== undefined) {
        waiting.needs--;
      }
    },
    decoded: (frame: number, band: number, picture: Picture) => {
      shown.add(band);
      frames.get(frame)?.parts.push({ band, picture });

      return frames.has(frame);
    },
    ready: () => {
      const inOrder = [...frames];
      const blocked = inOrder.findIndex(([, { needs, parts }]) => parts.length < needs);
      const ready = blocked === -1 ? inOrder : inOrder.slice(0, blocked);

      ready.forEach(([frame]) => frames.delete(frame));

      return ready.map(([frame, { parts }]) => ({ frame, parts }));
    },
    isStuck: () => {
      const hadBeenDecoding = wasDecoding;

      wasDecoding = [...frames.values()].some(({ needs, parts }) => parts.length < needs);

      return shown.size < Math.max(1, bandsOnScreen) && (!wasDecoding || hadBeenDecoding);
    },
  };
};
