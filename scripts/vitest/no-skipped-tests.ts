import type { Reporter, TestModule } from "vitest/node";

// Fails the run however a test was skipped, including from inside the test.
export default class NoSkippedTests implements Reporter {
  onTestRunEnd(modules: ReadonlyArray<TestModule>) {
    const skipped = modules.flatMap((module) => [...module.children.allTests("skipped")]);

    if (skipped.length > 0) {
      const names = skipped.map((test) => `  ${test.module.relativeModuleId} > ${test.fullName}`);

      console.error(["Skipped tests are not allowed:", ...names].join("\n"));
      process.exitCode = 1;
    }
  }
}
