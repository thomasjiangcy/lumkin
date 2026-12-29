import { homedir } from "node:os";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Schema } from "effect";

import { CommandFailed, xcrun } from "./simulator.ts";

const Teams = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Array(Schema.Struct({ teamID: Schema.String }))),
);

const onlyTeam = Effect.gen(function* () {
  const listed = yield* xcrun([
    "plutil",
    "-extract",
    "IDEProvisioningTeamByIdentifier",
    "json",
    "-o",
    "-",
    `${homedir()}/Library/Preferences/com.apple.dt.Xcode.plist`,
  ]);
  const teams = Object.values(yield* Schema.decodeEffect(Teams)(listed)).flat();
  const [team, ...others] = teams;

  if (team === undefined || others.length > 0) {
    return yield* new CommandFailed({
      message: `Xcode needs one Apple team, and has ${teams.length}. Look in Xcode, Settings, Apple Accounts.`,
    });
  }
  return team.teamID;
});

const release = xcrun(["git", "describe", "--tags", "--exact-match", "--dirty"]).pipe(
  Effect.map((tag) => /^v(\d+\.\d+\.\d+)$/.exec(tag.trim())?.[1]),
  Effect.filterOrFail((version) => version !== undefined),
  Effect.mapError(
    () => new CommandFailed({ message: "Check out the release to send, with nothing changed." }),
  ),
);

const upload = (team: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>destination</key>
  <string>upload</string>
  <key>testFlightInternalTestingOnly</key>
  <true/>
  <key>teamID</key>
  <string>${team}</string>
</dict>
</plist>
`;

const send = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const version = yield* release;
  const team = yield* onlyTeam;
  const directory = yield* fs.makeTempDirectoryScoped();
  const archive = `${directory}/Lumkin.xcarchive`;
  const options = `${directory}/upload.plist`;

  yield* fs.writeFileString(options, upload(team));
  yield* xcrun([
    "xcodebuild",
    "archive",
    "-quiet",
    "-project",
    "Lumkin.xcodeproj",
    "-scheme",
    "Lumkin",
    "-destination",
    "generic/platform=iOS",
    "-archivePath",
    archive,
    "-allowProvisioningUpdates",
    `DEVELOPMENT_TEAM=${team}`,
    `MARKETING_VERSION=${version}`,
  ]);
  yield* xcrun([
    "xcodebuild",
    "-exportArchive",
    "-archivePath",
    archive,
    "-exportOptionsPlist",
    options,
    "-exportPath",
    directory,
    "-allowProvisioningUpdates",
  ]);
  yield* Effect.sync(() => process.stdout.write(`Sent ${version} to TestFlight\n`));
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

NodeRuntime.runMain(send);
