import type * as Playwright from "playwright-core";

export const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";

export const fill = async (field: Playwright.Locator, text: string) => {
  const choices = field.locator("xpath=self::select");

  if ((await choices.count()) > 0) {
    await choices.selectOption({ label: text });
  } else {
    await field.fill(text);
  }
};
