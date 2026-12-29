import { Layer } from "effect";

import { SiteLimits } from "#browser/limits.ts";
import { LocalBrowser } from "#browser/local.ts";
import { BrowserPages } from "#browser/pages.ts";
import { BrowserProviders } from "#browser/providers.ts";
import { kernelBrowser } from "#kernel/browser.ts";
import { machineBrowser } from "#machines/browser.ts";

export const SharedBrowsing = Layer.merge(SiteLimits.layer, LocalBrowser.layer);

export const Browsers = BrowserPages.layer.pipe(
  Layer.provide(
    BrowserProviders.layerFrom({
      preferred: machineBrowser,
      fallback: LocalBrowser,
      whenRefused: kernelBrowser,
    }),
  ),
);
