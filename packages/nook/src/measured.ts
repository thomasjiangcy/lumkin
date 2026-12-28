export type Measured = {
  readonly words: number;
  readonly smallestText: number;
  readonly height: number;
  readonly tooWide: number;
  readonly tooSmallToTap: ReadonlyArray<string>;
  readonly hardToRead: ReadonlyArray<string>;
  readonly brokenInTwo: ReadonlyArray<string>;
  readonly cutOff: ReadonlyArray<string>;
  readonly onTopOfEachOther: ReadonlyArray<string>;
};
