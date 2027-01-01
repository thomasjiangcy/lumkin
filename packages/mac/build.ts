import { Effect } from "effect";

import { run } from "../ios/simulator.ts";

const signer = run("security", ["find-identity", "-v", "-p", "codesigning"]).pipe(
  Effect.map((listed) => /([0-9A-F]{40}) "Developer ID Application/.exec(listed)?.[1] ?? "-"),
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
      `CODE_SIGN_IDENTITY=${yield* signer}`,
    ],
    settings,
    import.meta.dirname,
  );
});
