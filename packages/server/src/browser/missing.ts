import type * as Playwright from "playwright-core";

import type { Missing } from "./rpcs.ts";

const mostTold = 10;
const cancelled = "net::ERR_ABORTED";

export const pageOf = (request: Playwright.Request) => {
  try {
    return request.frame().page();
  } catch {
    return undefined;
  }
};

export const pageItself = (request: Playwright.Request) => {
  const page = pageOf(request);

  return page !== undefined && request.frame() === page.mainFrame() ? page : undefined;
};

const kindOf = (request: Playwright.Request) => {
  const type = request.resourceType();

  return type === "stylesheet" || type === "script" ? type : undefined;
};

export const missingFiles = (whyRefused: (url: URL) => string | undefined) => {
  const notHere = new WeakMap<Playwright.Page, Map<string, Missing>>();

  const isMissing = (request: Playwright.Request, why: string) => {
    const page = pageItself(request);
    const kind = kindOf(request);

    if (page === undefined || kind === undefined) {
      return;
    }
    const files = notHere.get(page) ?? new Map<string, Missing>();

    notHere.set(page, files.set(request.url(), { kind, site: new URL(request.url()).host, why }));
  };
  const isHere = (request: Playwright.Request) => {
    const page = pageItself(request);

    if (page !== undefined) {
      notHere.get(page)?.delete(request.url());
    }
  };

  const isDone = (request: Playwright.Request) => {
    const status = request.existingResponse()?.status() ?? 200;
    const failure = request.failure()?.errorText;

    if (status >= 400) {
      isMissing(request, `The site answered with status ${status}.`);
    } else if (failure === undefined || failure === cancelled) {
      isHere(request);
    } else {
      isMissing(request, whyRefused(new URL(request.url())) ?? failure);
    }
  };

  const watch = (context: Playwright.BrowserContext) => {
    context.on("request", (request) => isMissing(request, "It hadn't arrived yet."));
    context.on("response", (response) => {
      const request = response.request();
      const page = request.isNavigationRequest() ? pageItself(request) : undefined;

      if (page !== undefined) {
        notHere.delete(page);
      }
    });
    context.on("requestfinished", isDone);
    context.on("requestfailed", isDone);
  };
  const on = (page: Playwright.Page): ReadonlyArray<Missing> => {
    const files = [...(notHere.get(page)?.values() ?? [])];
    const different = new Map(files.map((file) => [JSON.stringify(file), file]));

    return [...different.values()].slice(0, mostTold);
  };

  return { watch, on };
};
