import { Effect, Option } from "effect";

import type { Words } from "@lumkin/words/en.ts";
import { shortVersion } from "@lumkin/words/versions.ts";
import { setShared, sharedSetting } from "#control/settings.ts";
import { asOperator } from "#member/operator.ts";
import { written } from "#server-condition/condition.ts";
import { sayByItself } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";
import { isNewer, repository } from "./releases.ts";
import type { WhyNotUpdated } from "./request.ts";
import { Services, updaterOf } from "./services.ts";

const whyIn = (words: Words, because: WhyNotUpdated | undefined, log: string) => {
  switch (because?.reason) {
    case "sandboxes":
      return words.updateNoSandboxes;
    case "room":
      return words.updateNoRoom({ size: written(because.missing) });
    case "data":
      return words.updateBadData({ log, issues: `${repository}/issues` });
    case "download":
      return words.updateNotDownloaded({ log });
    case "start":
      return words.updateNotStarted({ log });
    case undefined:
      return words.updateSeeLog({ log });
  }
};

const logOf = Effect.fnUntraced(function* () {
  const { find } = yield* Services;
  const [service] = yield* find(process.execPath);
  const unit = service?.unit ?? "lumkin.service";
  const units = [updaterOf(unit), unit].map((name) => `_SYSTEMD_USER_UNIT=${name}`);

  return `\`sudo journalctl ${units.join(" ")} -n 100\``;
});

export const tellAboutUpdate = Effect.fn("releases.tellAboutUpdate")(function* (running: string) {
  const request = Option.getOrUndefined(yield* sharedSetting("update.request"));

  if (request?.step !== "failed" || request.told === true || !isNewer(request.to, running)) {
    return;
  }
  const log = yield* logOf();

  yield* setShared("update.request", { ...request, told: true });
  yield* asOperator(
    Effect.gen(function* () {
      const words = yield* ownersWords;
      const failed = words.updateFailed({
        version: shortVersion(request.to),
        running: shortVersion(running),
      });

      yield* sayByItself(`${failed} ${whyIn(words, request.because, log)}`);
    }),
  );
});
