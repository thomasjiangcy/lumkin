import { Duration, Effect } from "effect";
import type * as Playwright from "playwright-core";

import type { Field } from "@lumkin/api/live.ts";
import { type InPage, inPage } from "./fields-in-page.ts";

const picked = new Set(["date", "datetime-local", "month", "time", "week"]);
const toTheEnd = process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End";
const takenBackByKey = /^[\p{Letter}\p{Number}\p{Punctuation}\p{Zs}]{0,3}$/u;
const longestReading = Duration.seconds(1);

const inTime = <A>(answer: Promise<A>) =>
  Effect.runPromise(
    Effect.timeout(
      Effect.promise(() => answer),
      longestReading,
    ),
  );

export const fieldsOf = () => {
  const reading = new WeakMap<Playwright.Frame, Promise<Playwright.JSHandle<InPage>>>();
  let places = new Map<
    string,
    { readonly reader: Playwright.JSHandle<InPage>; readonly kind: string }
  >();

  const readerIn = (frame: Playwright.Frame) => {
    const reader = reading.get(frame) ?? frame.evaluateHandle<InPage>(inPage);

    reading.set(frame, reader);

    return reader;
  };

  const inFrame = async <A>(
    frame: Playwright.Frame,
    ask: (reader: Playwright.JSHandle<InPage>) => Promise<A>,
  ) => {
    try {
      return await ask(await readerIn(frame));
    } catch {
      reading.delete(frame);

      return await ask(await readerIn(frame));
    }
  };

  const inEach = async <A>(
    page: Playwright.Page,
    ask: (
      reader: Playwright.JSHandle<InPage>,
      frame: Playwright.Frame,
    ) => Promise<ReadonlyArray<A>>,
    without: (frame: Playwright.Frame) => boolean,
  ) => {
    const answers = page.frames().map((frame) =>
      inTime(inFrame(frame, (reader) => ask(reader, frame))).catch((error: unknown) => {
        reading.delete(frame);
        if (without(frame) || frame.isDetached()) {
          return [];
        }
        throw error;
      }),
    );

    return (await Promise.all(answers)).flat();
  };

  const cornerOf = async (frame: Playwright.Frame) =>
    frame.parentFrame() === null
      ? { x: 0, y: 0 }
      : await (await frame.frameElement()).boundingBox();

  return {
    on: async (page: Playwright.Page, density: number): Promise<ReadonlyArray<Field>> => {
      const now: typeof places = new Map();
      const fields = await inEach(
        page,
        async (reader, frame) => {
          const found = await reader.evaluate((page) => page.fields());
          const corner = found.length === 0 ? null : await cornerOf(frame);

          return corner === null
            ? []
            : found.map((field) => {
                now.set(field.id, { reader, kind: field.kind });

                return {
                  ...field,
                  x: (corner.x + field.x) * density,
                  y: (corner.y + field.y) * density,
                  width: field.width * density,
                  height: field.height * density,
                };
              });
        },
        (frame) => frame !== page.mainFrame(),
      );

      places = now;

      return fields;
    },
    secrets: async (page: Playwright.Page): Promise<ReadonlySet<string>> =>
      new Set(
        await inEach(
          page,
          (reader) => reader.evaluate((page) => page.secrets()),
          () => false,
        ),
      ),
    focus: async (id: string) => {
      await places.get(id)?.reader.evaluate((page, id) => page.focus(id), id);
    },
    write: async (page: Playwright.Page, id: string, text: string) => {
      const place = places.get(id);

      if (place === undefined) {
        return;
      }
      const { reader, kind } = place;
      const had = await reader.evaluate((page, id) => page.focus(id), id);
      const extra = had.slice(text.length);

      if (had === text) {
        return;
      }
      if (kind === "select") {
        const list = await reader.evaluateHandle((page, id) => page.element(id), id);

        await list.asElement()?.selectOption({ index: Number(text) });

        return;
      }
      if (!picked.has(kind) && text.startsWith(had)) {
        await page.keyboard.press(toTheEnd);
        await page.keyboard.insertText(text.slice(had.length));
      } else if (!picked.has(kind) && had.startsWith(text) && takenBackByKey.test(extra)) {
        await page.keyboard.press(toTheEnd);
        for (const _ of Array.from(extra)) {
          await page.keyboard.press("Backspace");
        }
      } else {
        const element = await reader.evaluateHandle((page, id) => page.element(id), id);

        await element.asElement()?.fill(text);
      }
    },
  };
};
