import { Config, Effect, Layer, Metric, Option, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { Otlp } from "effect/observability";

const settings = Config.all({
  endpoint: Config.option(Config.URL("OTEL_EXPORTER_OTLP_ENDPOINT")),
  headers: Config.Record(
    Schema.String,
    Schema.StringFromUriComponent,
    "OTEL_EXPORTER_OTLP_HEADERS",
  ).pipe(Config.withDefault(undefined)),
});

// Logs, metrics and traces leave the machine only when an endpoint is set.
export const Telemetry = Effect.gen(function* () {
  const { endpoint, headers } = yield* settings;

  if (Option.isNone(endpoint)) {
    return Layer.empty;
  }

  const exporter = Otlp.layerJson({
    baseUrl: endpoint.value.toString(),
    headers,
    resource: { serviceName: "lumkin" },
  }).pipe(Layer.provide(FetchHttpClient.layer));

  return Layer.merge(exporter, Metric.enableRuntimeMetricsLayer);
}).pipe(Layer.unwrap);
