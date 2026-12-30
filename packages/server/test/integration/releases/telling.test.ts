import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { setShared } from "#control/settings.ts";
import type { WhyNotUpdated } from "#releases/request.ts";
import { Services } from "#releases/services.ts";
import { tellAboutUpdate } from "#releases/telling.ts";
import { ServedLumkin } from "../one-person.ts";
import { said } from "../own-messages.ts";

const log =
  "`sudo journalctl _SYSTEMD_USER_UNIT=home-update.service _SYSTEMD_USER_UNIT=home.service -n 100`";

const whys: ReadonlyArray<readonly [WhyNotUpdated | undefined, string]> = [
  [
    { reason: "sandboxes" },
    'The new version runs commands in sandboxes, and this server can\'t open them yet. To allow them, follow "Let it open sandboxes" in https://heylumkin.com/setup.md, then tap Try again.',
  ],
  [
    { reason: "room", missing: 1.2e9 },
    "It needs 1.2 GB more room on the server's disk. Free some up or make the disk bigger, then tap Try again.",
  ],
  [
    { reason: "data" },
    `The new version didn't work with a copy of everything here, so I changed nothing. Trying again won't help until there's a newer version.\n\nTo help get it fixed, report what this shows at https://github.com/thomasjiangcy/lumkin/issues, leaving out anything private: ${log}`,
  ],
  [
    { reason: "download" },
    `The new version didn't download properly. Wait a few minutes, then tap Try again. If it keeps failing, this shows why: ${log}`,
  ],
  [
    { reason: "start" },
    `The new version didn't start, so I put the old one and your data back. This shows why: ${log}`,
  ],
  [undefined, `This shows why: ${log}`],
];

it.live("says once why an update failed, and what to do about it", () =>
  Effect.gen(function* () {
    for (const [because, why] of whys) {
      yield* setShared("update.request", {
        to: "0.33.0",
        step: "failed",
        ...(because === undefined ? {} : { because }),
      });
      yield* tellAboutUpdate("0.32.0");
      yield* tellAboutUpdate("0.32.0");
      expect(yield* said).toEqual([`I couldn't update to 0.33, so I'm still on 0.32. ${why}`]);
    }
  }).pipe(
    Effect.provideService(Services, {
      ...Services.defaultValue(),
      find: () => Effect.succeed([{ unit: "home.service", data: "", health: "" }]),
    }),
    Effect.scoped,
    Effect.provide([ServedLumkin, NodeServices.layer]),
  ),
);
