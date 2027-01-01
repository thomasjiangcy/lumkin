import { Effect } from "effect";

import { run } from "../ios/simulator.ts";

export const signing = run("security", ["find-identity", "-v", "-p", "codesigning"]).pipe(
  Effect.map((listed) => {
    const [, identity = "-", team = ""] =
      /([0-9A-F]{40}) "Developer ID Application[^"]*\((\w+)\)"/.exec(listed) ?? [];

    return [`CODE_SIGN_IDENTITY=${identity}`, `DEVELOPMENT_TEAM=${team}`];
  }),
);

export const xcodebuild = Effect.fnUntraced(function* (
  action: "build" | "test",
  scheme: "Lumkin" | "Workbench",
  settings: Record<string, string> = {},
) {
  return yield* run(
    "xcrun",
    [
      "xcodebuild",
      action,
      "-project",
      "Lumkin.xcodeproj",
      "-scheme",
      scheme,
      "-destination",
      "platform=macOS",
      "-derivedDataPath",
      "dist/build",
      ...(yield* signing),
    ],
    settings,
    import.meta.dirname,
  );
});
