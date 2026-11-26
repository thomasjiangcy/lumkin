import { RuleConfigSeverity, type UserConfig } from "@commitlint/types";

export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    // Each paragraph of a body is one line, however long.
    "body-max-line-length": [RuleConfigSeverity.Disabled],
  },
} satisfies UserConfig;
