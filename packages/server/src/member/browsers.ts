import { Layer } from "effect";

import { localBrowser } from "#browser/local.ts";
import { BrowserPages } from "#browser/pages.ts";
import { BrowserProviders } from "#browser/providers.ts";

export const Browsers = BrowserPages.layer.pipe(
  Layer.provide(BrowserProviders.layerFrom(localBrowser)),
);
