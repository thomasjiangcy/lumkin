import type { Measured } from "./measured.ts";

declare global {
  var measureNook: () => Measured;
}

type Colour = readonly [red: number, green: number, blue: number, opacity: number];

const smallestTarget = 40;
const largeText = 24;
const mostNamed = 4;
const mostCompared = 300;

const tapped = "button, a, select, textarea, input:not([type=range])";
const ticked = "[type=checkbox], [type=radio]";
const wholeWord = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\d]{2,16}/gu;

const isShown = (element: Element) =>
  element.checkVisibility({ opacityProperty: true, visibilityProperty: true });

const nameOf = (element: Element) => {
  const text =
    element.getAttribute("aria-label") ||
    element.textContent ||
    (element instanceof HTMLInputElement && element.labels?.[0]?.textContent) ||
    element.getAttribute("placeholder") ||
    element.tagName;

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

const parentsOf = (element: Element): ReadonlyArray<Element> =>
  element.parentElement === null
    ? []
    : [element.parentElement, ...parentsOf(element.parentElement)];

const opacityOf = (element: Element) =>
  [element, ...parentsOf(element)].reduce(
    (sum, each) => sum * Number(getComputedStyle(each).opacity),
    1,
  );

const fadedBy = ([red, green, blue, opacity]: Colour, by: number): Colour => [
  red,
  green,
  blue,
  opacity * by,
];

const colours = /(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\([^()]*\)/g;

const paintOf = (element: Element): ReadonlyArray<Colour> | undefined => {
  const { backgroundColor, backgroundImage, fill } = getComputedStyle(element);

  if (element instanceof SVGGeometryElement) {
    return fill.startsWith("url") ? undefined : [colourOf(fill === "none" ? "transparent" : fill)];
  }
  if (backgroundImage === "none") {
    return [colourOf(backgroundColor)];
  }
  const stops = backgroundImage.includes("url(") ? [] : (backgroundImage.match(colours) ?? []);

  return stops.length === 0 ? undefined : stops.map(colourOf);
};

const behind = (elements: ReadonlyArray<Element>): ReadonlyArray<Colour> => {
  const [first, ...rest] = elements;

  if (first === undefined) {
    return [[255, 255, 255, 1]];
  }
  const paint = paintOf(first)?.map((colour) => fadedBy(colour, opacityOf(first)));

  if (paint === undefined || paint.every(([, , , opacity]) => opacity === 1)) {
    return paint ?? [];
  }
  return paint.flatMap((colour) => behind(rest).map((below) => over(colour, below)));
};

const under = (element: Element, { left, top, width, height }: DOMRect) => {
  const stack = document.elementsFromPoint(left + width / 2, top + height / 2);
  const at = stack.indexOf(element);

  return at === -1 ? [element, ...parentsOf(element)] : stack.slice(at);
};

const lightness = ([red, green, blue]: Colour) => {
  const linear = (value: number) => {
    const part = value / 255;

    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

const contrastOf = (element: Element, box: DOMRect, part?: "::placeholder") => {
  const { color, fill } = getComputedStyle(element, part);
  const inDrawing = element.closest("svg") !== null;
  const ink = fadedBy(colourOf(inDrawing ? fill : color), opacityOf(element));
  const backs = behind(under(element, box));

  if (backs.length === 0) {
    return Infinity;
  }
  return Math.max(
    ...backs.map((back) => {
      const front = over(ink, back);
      const [lighter = 0, darker = 0] = [lightness(front), lightness(back)].sort((a, b) => b - a);

      return (lighter + 0.05) / (darker + 0.05);
    }),
  );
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

const clipped = (element: Element) =>
  getComputedStyle(element).overflowX !== "visible" ||
  getComputedStyle(element).overflowY !== "visible";

const shownPart = (element: Element, box: DOMRect) =>
  [element, ...parentsOf(element)]
    .filter((each) => each !== document.body && each !== document.documentElement && clipped(each))
    .reduce((part, each) => {
      const edge = each.getBoundingClientRect();
      const left = Math.max(part.left, edge.left);
      const top = Math.max(part.top, edge.top);

      return new DOMRect(
        left,
        top,
        Math.max(0, Math.min(part.right, edge.right) - left),
        Math.max(0, Math.min(part.bottom, edge.bottom) - top),
      );
    }, box);

const isCutOff = (element: Element, box: DOMRect) => {
  const spare = sizeOf(element) * 0.3;

  for (const each of [element, ...parentsOf(element)]) {
    const { overflowX, overflowY } = getComputedStyle(each);

    if (/auto|scroll/.test(`${overflowX} ${overflowY}`) || each === document.body) {
      return false;
    }
    const edge = each.getBoundingClientRect();

    if (
      (/hidden|clip/.test(overflowX) && (box.right > edge.right + 2 || box.left < edge.left - 2)) ||
      (/hidden|clip/.test(overflowY) &&
        (box.bottom > edge.bottom + spare || box.top < edge.top - spare))
    ) {
      return true;
    }
  }

  return false;
};

const targetOf = (element: Element) => {
  const own = element.getBoundingClientRect();
  const labels =
    element instanceof HTMLInputElement && element.matches(ticked) ? (element.labels ?? []) : [];

  return [...labels]
    .map((label) => label.getBoundingClientRect())
    .reduce(
      (most, { width, height }) =>
        Math.min(width, height) > Math.min(most.width, most.height) ? { width, height } : most,
      { width: own.width, height: own.height },
    );
};

const isInSentence = (element: Element) =>
  element.matches("a") &&
  getComputedStyle(element).display === "inline" &&
  (element.parentElement?.textContent ?? "").trim() !== element.textContent.trim();

const textsIn = (root: Element) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Array<{
    readonly text: Text;
    readonly element: Element;
    readonly whole: DOMRect;
    readonly box: DOMRect;
  }> = [];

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
      const whole = boxOf(currentNode).getBoundingClientRect();
      const box = shownPart(element, whole);

      if (box.width > 1 && box.height > 1) {
        texts.push({ text: currentNode, element, whole, box });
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
  const everyText = textsIn(front);
  const texts = everyText.filter(({ element }) => element.closest("svg") === null);
  const hinting = [...front.querySelectorAll(":is(input, textarea):placeholder-shown")].filter(
    (element) => isShown(element) && element.getAttribute("placeholder")?.trim() !== "",
  );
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
          const { width, height } = targetOf(element);

          return (
            isShown(element) &&
            width > 1 &&
            !isInSentence(element) &&
            !(element.matches(ticked) && element.closest(".row") !== null) &&
            Math.min(width, height) < smallestTarget
          );
        })
        .map(nameOf),
    ),
    hardToRead: named([
      ...everyText
        .filter(({ element }) => element.closest(":disabled") === null)
        .filter(
          ({ element, box }) => contrastOf(element, box) < (sizeOf(element) >= largeText ? 3 : 4.5),
        )
        .map(({ element }) => nameOf(element)),
      ...hinting
        .filter(
          (element) => contrastOf(element, element.getBoundingClientRect(), "::placeholder") < 4.5,
        )
        .map(nameOf),
    ]),
    brokenInTwo: named(texts.flatMap(({ text }) => brokenWords(text))),
    cutOff: named(
      texts
        .filter(({ element, whole }) => isCutOff(element, whole))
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
