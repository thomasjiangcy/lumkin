import type { Measured } from "./measured.ts";

declare global {
  var measureNook: () => Measured;
}

type Colour = readonly [red: number, green: number, blue: number, opacity: number];

const smallestTarget = 40;
const largeText = 24;
const mostNamed = 4;
const mostCompared = 300;

const tapped =
  "button, a, select, textarea, input:not([type=checkbox], [type=radio], [type=range])";
const wholeWord = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\d]{2,16}/gu;

const isShown = (element: Element) =>
  element.checkVisibility({ opacityProperty: true, visibilityProperty: true });

const nameOf = (element: Element) => {
  const text = element.getAttribute("aria-label") || element.textContent || element.tagName;

  return `"${text.trim().replaceAll(/\s+/g, " ").slice(0, 30)}"`;
};

const named = (names: Iterable<string>) => [...new Set(names)].slice(0, mostNamed);

const painter = document.createElement("canvas").getContext("2d", { willReadFrequently: true });

const colourOf = (css: string): Colour => {
  if (painter === null) {
    return [0, 0, 0, 0];
  }
  painter.clearRect(0, 0, 1, 1);
  painter.fillStyle = css;
  painter.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, opacity = 0] = painter.getImageData(0, 0, 1, 1).data;

  return [red, green, blue, opacity / 255];
};

const over = ([r, g, b, opacity]: Colour, [r2, g2, b2]: Colour): Colour => {
  const mix = (top: number, bottom: number) => top * opacity + bottom * (1 - opacity);

  return [mix(r, r2), mix(g, g2), mix(b, b2), 1];
};

const behind = (element: Element | null): Colour | undefined => {
  if (element === null) {
    return [255, 255, 255, 1];
  }
  const { backgroundColor, backgroundImage } = getComputedStyle(element);

  if (backgroundImage !== "none") {
    return undefined;
  }
  const colour = colourOf(backgroundColor);

  if (colour[3] === 1) {
    return colour;
  }
  const below = behind(element.parentElement);

  return below && over(colour, below);
};

const lightness = ([red, green, blue]: Colour) => {
  const linear = (value: number) => {
    const part = value / 255;

    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

const contrastOf = (element: Element) => {
  const back = behind(element);

  if (back === undefined) {
    return Infinity;
  }
  const front = over(colourOf(getComputedStyle(element).color), back);
  const [lighter = 0, darker = 0] = [lightness(front), lightness(back)].sort((a, b) => b - a);

  return (lighter + 0.05) / (darker + 0.05);
};

const sizeOf = (element: Element) => parseFloat(getComputedStyle(element).fontSize);

const floats = (element: Element | null, within: Element): boolean =>
  element !== null &&
  element !== within &&
  (/fixed|sticky/.test(getComputedStyle(element).position) ||
    floats(element.parentElement, within));

const boxOf = (text: Text, start = 0, end = text.length) => {
  const range = document.createRange();

  range.setStart(text, start);
  range.setEnd(text, end);

  return range;
};

const textsIn = (root: Element) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Array<{ readonly text: Text; readonly element: Element; readonly box: DOMRect }> =
    [];

  while (walker.nextNode()) {
    const { currentNode } = walker;
    const element = currentNode.parentElement;

    if (
      currentNode instanceof Text &&
      currentNode.data.trim() !== "" &&
      element !== null &&
      element.closest("script, style, option") === null &&
      isShown(element)
    ) {
      const box = boxOf(currentNode).getBoundingClientRect();

      if (box.width > 1) {
        texts.push({ text: currentNode, element, box });
      }
    }
  }

  return texts;
};

const brokenWords = (text: Text) =>
  [...text.data.matchAll(wholeWord)].flatMap(({ index, 0: word }) => {
    const lines = [...boxOf(text, index, index + word.length).getClientRects()].filter(
      ({ width }) => width > 1,
    );
    const [first] = lines;
    const last = lines.at(-1);

    return first && last && Math.abs(first.top - last.top) > 6 ? [word] : [];
  });

const overlap = (one: DOMRect, other: DOMRect) =>
  Math.min(one.right, other.right) - Math.max(one.left, other.left) > 4 &&
  Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 6;

globalThis.measureNook = () => {
  const page = document.documentElement;
  const front = document.querySelector("dialog[open]") ?? document.body;
  const texts = textsIn(front).filter(({ element }) => element.closest("svg") === null);
  const onScreen = textsIn(document.body).filter(
    ({ box }) => box.top < innerHeight && box.bottom > 0,
  );
  const resting = texts.filter(({ element }) => !floats(element, front)).slice(0, mostCompared);

  return {
    words: onScreen.reduce((sum, { text }) => sum + text.data.trim().split(/\s+/).length, 0),
    smallestText: Math.min(...onScreen.map(({ element }) => sizeOf(element))),
    height: page.scrollHeight,
    tooWide: Math.max(0, page.scrollWidth - innerWidth),
    tooSmallToTap: named(
      [...front.querySelectorAll(tapped)]
        .filter((element) => {
          const { width, height } = element.getBoundingClientRect();

          return isShown(element) && width > 0 && Math.min(width, height) < smallestTarget;
        })
        .map(nameOf),
    ),
    hardToRead: named(
      texts
        .filter(({ element }) => element.closest(":disabled") === null)
        .filter(({ element }) => contrastOf(element) < (sizeOf(element) >= largeText ? 3 : 4.5))
        .map(({ element }) => nameOf(element)),
    ),
    brokenInTwo: named(texts.flatMap(({ text }) => brokenWords(text))),
    cutOff: named(
      texts
        .filter(
          ({ element }) =>
            /hidden|clip/.test(getComputedStyle(element).overflowX) &&
            element.scrollWidth > element.clientWidth + 2,
        )
        .map(({ element }) => nameOf(element)),
    ),
    onTopOfEachOther: named(
      resting.flatMap((one, index) =>
        resting
          .slice(index + 1)
          .filter(
            (other) =>
              !one.element.contains(other.element) &&
              !other.element.contains(one.element) &&
              overlap(one.box, other.box),
          )
          .map((other) => `${nameOf(one.element)} and ${nameOf(other.element)}`),
      ),
    ),
  };
};
