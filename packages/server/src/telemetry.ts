import { ConfigProvider, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Otlp, OtlpSerialization } from "effect/observability";

import { version } from "./version.ts";

const specDefaults = ConfigProvider.fromUnknown({
  OTEL_TRACES_EXPORTER: ["otlp"],
  OTEL_LOGS_EXPORTER: ["otlp"],
  OTEL_METRICS_EXPORTER: ["otlp"],
});

export const layerNoDeps = Otlp.layerFromConfig({
  resource: { serviceName: "lumkin", serviceVersion: version },
  loggerMergeWithExisting: true,
}).pipe(Layer.provide(ConfigProvider.layerAdd(specDefaults)));

export const layer = layerNoDeps.pipe(
  Layer.provide([OtlpSerialization.layerProtobuf, FetchHttpClient.layer]),
);
