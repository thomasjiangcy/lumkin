import { homedir } from "node:os";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Console, Effect } from "effect";

import { CommandFailed, run } from "../ios/simulator.ts";
import { signing } from "./build.ts";

const [, , version = ""] = process.argv;
const releases = "https://github.com/thomasjiangcy/lumkin/releases";
const made = "dist/release";
const build = "dist/release-build";
const app = `${made}/app/Lumkin.app`;
const download = `${made}/download/Lumkin.dmg`;
const sparkleKit = `${build}/SourcePackages/artifacts/sparkle/Sparkle`;
const sparkle = `${app}/Contents/Frameworks/Sparkle.framework`;

const here = (program: string, ...args: ReadonlyArray<string>) =>
  run(program, args, {}, import.meta.dirname);

const buildApp = Effect.fnUntraced(function* (settings: ReadonlyArray<string>) {
  yield* here(
    "xcrun",
    "xcodebuild",
    "build",
    "-project",
    "Lumkin.xcodeproj",
    "-scheme",
    "Lumkin",
    "-configuration",
    "Release",
    "-destination",
    "generic/platform=macOS",
    "-derivedDataPath",
    build,
    `MARKETING_VERSION=${version}`,
    `CURRENT_PROJECT_VERSION=${version}`,
    "CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO",
    "DEPLOYMENT_POSTPROCESSING=YES",
    "STRIP_INSTALLED_PRODUCT=YES",
    ...settings,
  );
  yield* here("rm", "-rf", made);
  yield* here("mkdir", "-p", `${made}/app`, `${made}/download`);
  yield* here("ditto", `${build}/Build/Products/Release/Lumkin.app`, app);
  yield* here("cp", `${sparkleKit}/LICENSE`, `${app}/Contents/Resources/sparkle-license.txt`);
  yield* here("ln", "-s", "/Applications", `${made}/app/Applications`);
  if ((yield* here("strings", "-a", `${app}/Contents/MacOS/Lumkin`)).includes(homedir())) {
    return yield* new CommandFailed({ message: "The app has your home folder's path in it." });
  }
});

const sign = (identity: string, ...args: ReadonlyArray<string>) =>
  here("codesign", "--force", "--timestamp", "--options", "runtime", "--sign", identity, ...args);

const signApp = Effect.fnUntraced(function* (identity: string) {
  const parts = [
    `${sparkle}/Versions/B/XPCServices/Installer.xpc`,
    `${sparkle}/Versions/B/XPCServices/Downloader.xpc`,
    `${sparkle}/Versions/B/Autoupdate`,
    `${sparkle}/Versions/B/Updater.app`,
    sparkle,
    `${app}/Contents/PlugIns/Sharer.appex`,
    app,
  ];

  for (const part of parts) {
    yield* sign(identity, "--preserve-metadata=entitlements", part);
  }
  yield* here("codesign", "--verify", "--deep", "--strict", app);
});

const makeDownload = Effect.fnUntraced(function* (identity: string) {
  yield* here(
    "diskutil",
    "image",
    "create",
    "from",
    "--format",
    "ULFO",
    "--volumeName",
    "Lumkin",
    `${made}/app`,
    download,
  );
  yield* here("rm", "-r", `${made}/app`);
  yield* here("codesign", "--force", "--timestamp", "--sign", identity, download);
  yield* here("xcrun", "notarytool", "submit", download, "--keychain-profile", "lumkin", "--wait");
  yield* here("xcrun", "stapler", "staple", download);
  yield* here(
    "spctl",
    "--assess",
    "--type",
    "open",
    "--context",
    "context:primary-signature",
    download,
  );
});

const makeFeed = Effect.gen(function* () {
  const feed = `${made}/download/Lumkin.xml`;

  yield* here(
    `${sparkleKit}/bin/generate_appcast`,
    "--account",
    "lumkin",
    "--maximum-deltas",
    "0",
    "--download-url-prefix",
    `${releases}/download/v${version}/`,
    "-o",
    feed,
    `${made}/download`,
  );
  if (!(yield* here("cat", feed)).includes("sparkle:edSignature=")) {
    return yield* new CommandFailed({
      message: "The update isn't signed. Is its key in your keychain?",
    });
  }
});

const release = Effect.gen(function* () {
  const settings = yield* signing;
  const identity = settings[0]?.replace("CODE_SIGN_IDENTITY=", "") ?? "-";

  if (identity === "-") {
    return yield* new CommandFailed({ message: "There's no Developer ID in your keychain." });
  }
  yield* here("xcrun", "notarytool", "history", "--keychain-profile", "lumkin");
  yield* buildApp(settings);
  yield* signApp(identity);
  yield* makeDownload(identity);
  yield* makeFeed;
  yield* Console.log(`${import.meta.dirname}/${made}/download`);
});

NodeRuntime.runMain(release);
