import { performance } from "node:perf_hooks";

import type { Reporter, TestModule } from "vitest/node";

const shown = 5;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

interface Timing {
  readonly importing: number;
  readonly running: number;
}

const total = ({ importing, running }: Timing) => importing + running;

// Prints how long the run took and its slowest files, so the time tests take stays in view. A
// file's tests are timed from its first start to its last end, since they run at once and adding
// them up would count the same time more than once. Importing is shown apart, since every file
// pays it again for the same modules.
export default class SlowestFiles implements Reporter {
  private runStarted = 0;
  private readonly started = new Map<string, number>();
  private readonly timings = new Map<string, Timing>();

  onTestRunStart() {
    this.runStarted = performance.now();
  }

  onTestModuleStart(module: TestModule) {
    this.started.set(module.moduleId, performance.now());
  }

  onTestModuleEnd(module: TestModule) {
    const started = this.started.get(module.moduleId);

    if (started !== undefined) {
      this.timings.set(module.relativeModuleId, {
        // Vitest starts a file once it has imported it.
        importing: module.diagnostic().collectDuration,
        running: performance.now() - started,
      });
    }
  }

  onTestRunEnd() {
    const slowest = [...this.timings].sort(([, a], [, b]) => total(b) - total(a)).slice(0, shown);
    const width = Math.max(...slowest.map(([, timing]) => seconds(total(timing)).length));
    const rows = slowest.map(
      ([file, timing]) =>
        `  ${seconds(total(timing)).padStart(width)}  ${file} ` +
        `(importing ${seconds(timing.importing)}, running ${seconds(timing.running)})`,
    );

    console.log(
      [`Took ${seconds(performance.now() - this.runStarted)}. Slowest files:`, ...rows].join("\n"),
    );
  }
}
