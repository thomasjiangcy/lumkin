export type Word = { readonly word: string; readonly start: number; readonly end: number };

const middleOf = ({ start, end }: Word) => (start + end) / 2;

const plain = ({ word }: Word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const secondsApart = 1;

const heardByBoth = (before: ReadonlyArray<Word>, after: ReadonlyArray<Word>) => {
  const same = (at: number, next: number) => {
    const one = before[at];
    const other = after[next];

    return (
      one !== undefined &&
      other !== undefined &&
      plain(one) === plain(other) &&
      Math.abs(middleOf(one) - middleOf(other)) < secondsApart
    );
  };
  let longest = { at: 0, next: 0, length: 0 };

  for (let at = 0; at < before.length; at++) {
    for (let next = 0; next < after.length; next++) {
      let length = 0;

      while (same(at + length, next + length)) {
        length++;
      }
      if (length > longest.length) {
        longest = { at, next, length };
      }
    }
  }

  return longest;
};

export const joinedAt = (
  before: ReadonlyArray<Word>,
  after: ReadonlyArray<Word>,
  cut: number,
  overlap: number,
): ReadonlyArray<Word> => {
  const first = before.findIndex((word) => middleOf(word) >= cut - overlap);
  const from = first === -1 ? before.length : first;
  const last = after.findIndex((word) => middleOf(word) > cut + overlap);
  const { at, next, length } = heardByBoth(
    before.slice(from),
    after.slice(0, last === -1 ? after.length : last),
  );

  if (length === 0) {
    return [
      ...before.filter((word) => middleOf(word) < cut),
      ...after.filter((word) => middleOf(word) >= cut),
    ];
  }
  const half = Math.ceil(length / 2);

  return [...before.slice(0, from + at + half), ...after.slice(next + half)];
};
