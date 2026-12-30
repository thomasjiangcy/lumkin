import { Effect, Option } from "effect";

import type { Words } from "@lumkin/words/en.ts";
import { shortVersion } from "@lumkin/words/versions.ts";
import { setShared, sharedSetting } from "#control/settings.ts";
import { asOperator } from "#member/operator.ts";
import { sayByItself } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";
import { isNewer } from "./releases.ts";
import type { WhyNotUpdated } from "./request.ts";

const whyIn = (words: Words, because: WhyNotUpdated | undefined) => {
  switch (because) {
    case "sandboxes":
      return words.updateNoSandboxes;
    case "room":
      return words.updateNoRoom;
    case "data":
      return words.updateBadData;
    case "download":
      return words.updateNotDownloaded;
    case "start":
      return words.updateNotStarted;
    case undefined:
      return words.updateSeeLog;
  }
};

export const tellAboutUpdate = Effect.fn("releases.tellAboutUpdate")(function* (running: string) {
  const request = Option.getOrUndefined(yield* sharedSetting("update.request"));

  if (request?.step !== "failed" || request.told === true || !isNewer(request.to, running)) {
    return;
  }
  yield* setShared("update.request", { ...request, told: true });
  yield* asOperator(
    Effect.gen(function* () {
      const words = yield* ownersWords;
      const failed = words.updateFailed({
        version: shortVersion(request.to),
        running: shortVersion(running),
      });

      yield* sayByItself(`${failed} ${whyIn(words, request.because)}`);
    }),
  );
});
