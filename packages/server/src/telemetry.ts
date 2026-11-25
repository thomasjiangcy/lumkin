import * as Sentry from "@sentry/effect/server";
import { Config, Effect, Layer, Logger, Metric, Option, Tracer } from "effect";

const settings = Config.all({
  dsn: Config.option(Config.URL("SENTRY_DSN")),
  local: Config.option(Config.URL("SENTRY_SPOTLIGHT")),
});

// Sentry's own Effect logger drops annotations and causes.
const SentryLogger = Logger.make((options) => {
  const { annotations, cause, message } = Logger.formatStructured.log(options);
  const text = typeof message === "string" ? message : JSON.stringify(message);
  const attributes = { ...annotations, ...(cause === undefined ? {} : { cause }) };

  switch (options.logLevel) {
    case "Fatal":
      return Sentry.logger.fatal(text, attributes);
    case "Error":
      return Sentry.logger.error(text, attributes);
    case "Warn":
      return Sentry.logger.warn(text, attributes);
    case "Info":
      return Sentry.logger.info(text, attributes);
    case "Debug":
      return Sentry.logger.debug(text, attributes);
    case "Trace":
      return Sentry.logger.trace(text, attributes);
    default:
      return undefined;
  }
});

// Sentry collects all of this unless told not to. Lumkin handles private data.
const dataCollection: Sentry.NodeOptions["dataCollection"] = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  graphQL: { document: false, variables: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
};

const exporter = (destination: Sentry.NodeOptions) =>
  Layer.mergeAll(
    Sentry.effectLayer({
      ...destination,
      dataCollection,
      includeServerName: false,
      tracesSampleRate: 1,
    }),
    Layer.succeed(Tracer.Tracer, Sentry.SentryEffectTracer),
    Logger.layer([SentryLogger], { mergeWithExisting: true }),
    Sentry.SentryEffectMetricsLayer,
    Metric.enableRuntimeMetricsLayer,
    Layer.effectDiscard(Effect.addFinalizer(() => Effect.promise(() => Sentry.close(2000)))),
  );

// Telemetry leaves the process only when a destination is set.
export const Telemetry = Effect.gen(function* () {
  const { dsn, local } = yield* settings;

  if (Option.isSome(local)) {
    // Sentry does not wait for its Spotlight connection when it closes, but it
    // does wait for a tunnel. The placeholder DSN is never contacted.
    return exporter({
      dsn: "https://local@localhost/0",
      environment: "development",
      spotlight: false,
      tunnel: local.value.toString(),
    });
  }

  if (Option.isSome(dsn)) {
    return exporter({ dsn: dsn.value.toString(), spotlight: false });
  }

  return Layer.empty;
}).pipe(Layer.unwrap);
