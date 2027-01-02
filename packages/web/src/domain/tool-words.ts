import { Predicate, Schema } from "effect";

import { type Connected, ModelProvider, Permission } from "@lumkin/api/providers.ts";
import { gap } from "@lumkin/words/around.ts";
import { deviceName } from "@lumkin/words/devices.ts";
import { onPlan, services } from "./providers.ts";
import { words } from "#words.ts";

export interface ToolWords {
  readonly doing: string;
  readonly done: string;
  readonly code?: string;
  readonly once?: string;
  readonly several?: (count: number) => string;
}

export const plain = (text: string, code = "") => text.replace(gap, () => code).trim();

const permissions: Readonly<Record<typeof Permission.Type, string>> = {
  read_email: words.permissionsReadEmail,
  write_drafts: words.permissionsWriteDrafts,
  organize_email: words.permissionsOrganizeEmail,
  read_calendars: words.permissionsReadCalendars,
  change_events: words.permissionsChangeEvents,
  read_files: words.permissionsReadFiles,
};

const step = (doing: string, done: string, several?: ToolWords["several"]): ToolWords => ({
  doing,
  done,
  ...(several === undefined ? {} : { several }),
});

const withCode = (
  code: string,
  doing: (gaps: { readonly code: string }) => string,
  done: (gaps: { readonly code: string }) => string,
  once: string,
  several: (gaps: { readonly count: number }) => string,
  twice?: string,
): ToolWords => ({
  doing: doing({ code: gap }),
  done: done({ code: gap }),
  code,
  once,
  several: (count) => (count === 2 && twice !== undefined ? twice : several({ count })),
});

const connecting = (name: string) =>
  step(words.stepsConnectDoing({ name }), words.stepsConnectDone({ name }));

export const connectedWords = (connected: typeof Connected.Type) => {
  switch (connected.kind) {
    case "model": {
      const service = services[connected.provider];

      return onPlan.has(connected.provider)
        ? words.connectedPlan({ service })
        : words.connectedApi({ service });
    }
    case "google": {
      const { account, without = [] } = connected;

      return without.length > 1
        ? words.connectedWithoutBoth({ account })
        : without.includes("email")
          ? words.connectedWithoutEmail({ account })
          : without.includes("calendars")
            ? words.connectedWithoutCalendars({ account })
            : words.stepsConnectDone({ name: account });
    }
    case "permission":
      return words.connectedPermission({
        what: permissions[connected.permission],
        account: connected.account,
      });
    case "google-drive":
      return words.connectedGoogleDrive;
    case "telegram":
      return words.stepsConnectDone({ name: `@${connected.account}` });
    case "whatsapp":
      return words.stepsConnectDone({ name: words.servicesWhatsapp });
    case "search":
      return words.stepsConnectDone({ name: words.servicesSearch });
    case "browser":
      return words.stepsConnectDone({ name: words.servicesBrowser });
    case "transcription":
      return words.stepsTurnOnTranscriptionDone;
    case "machine":
      return words.connectedMachine({ name: connected.name });
    case "ios":
      return words.connectedApp;
    case "device":
      return words.connectedDevice({ device: deviceName(words, connected.device) });
    case "large-files":
      return words.connectedLargeFiles;
    case "notifications":
      return words.stepsSetUpNotificationsDone;
    case "files":
      return connected.did === "moved"
        ? words.connectedMovedFiles
        : connected.did === "deleted-old"
          ? words.connectedDeletedOldFiles
          : words.connectedChangedFilesKey;
    case "backups":
      return connected.did === "turned-on" ? words.connectedBackups : words.connectedChangedBackups;
    case "invite":
      return words.connectedPerson({ name: connected.name });
    case "credentials": {
      const [name, ...others] = connected.names;

      return name === undefined || others.length > 0
        ? words.stepsRequestCredentialsDone
        : words.connectedCredential({ name });
    }
  }
};

const connectWords = (service: string) => {
  switch (service) {
    case "model":
      return step(words.stepsConnectModelDoing, words.stepsConnectModelDone);
    case "images":
      return step(words.stepsSetUpImagesDoing, words.stepsSetUpImagesDone);
    case "telegram":
      return connecting(words.servicesTelegram);
    case "browser":
      return connecting(words.servicesBrowser);
    case "whatsapp":
      return connecting(words.servicesWhatsapp);
    case "transcription":
      return step(words.stepsTurnOnTranscriptionDoing, words.stepsTurnOnTranscriptionDone);
    case "files":
      return step(words.stepsChooseFileStoreDoing, words.stepsChooseFileStoreDone);
    case "backups":
      return step(words.stepsSetUpBackupsDoing, words.stepsSetUpBackupsDone);
    case "notifications":
      return step(words.stepsSetUpNotificationsDoing, words.stepsSetUpNotificationsDone);
    case "search":
      return step(words.stepsGetMoreSearchesDoing, words.stepsGetMoreSearchesDone);
    default:
      return connecting(words.servicesGoogle);
  }
};

const disconnectWords = (service: string, account: string) => {
  const provider = service === "model" ? account : service;

  if (Schema.is(ModelProvider)(provider)) {
    const named = { service: services[provider] };

    return onPlan.has(provider)
      ? step(words.stepsDisconnectPlanDoing(named), words.stepsDisconnectPlanDone(named))
      : step(words.stepsDisconnectKeyDoing(named), words.stepsDisconnectKeyDone(named));
  }
  if (service === "model") {
    return step(words.stepsDisconnectModelDoing, words.stepsDisconnectModelDone);
  }
  if (service === "transcription") {
    return step(words.stepsTurnOffTranscriptionDoing, words.stepsTurnOffTranscriptionDone);
  }
  if (service === "backups") {
    return step(words.stepsTurnOffBackupsDoing, words.stepsTurnOffBackupsDone);
  }
  const name =
    service === "search"
      ? words.servicesSearch
      : service === "telegram"
        ? words.servicesTelegram
        : service === "browser"
          ? words.servicesBrowser
          : service === "whatsapp"
            ? words.servicesWhatsapp
            : account || words.servicesGoogle;

  return step(words.stepsDisconnectDoing({ name }), words.stepsDisconnectDone({ name }));
};

const permissionWords = (permission: string) => {
  if (!Schema.is(Permission)(permission)) {
    return step(words.stepsGetPermissionDoing, words.stepsGetPermissionDone);
  }
  const what = permissions[permission];

  return step(words.stepsGetPermissionToDoing({ what }), words.stepsGetPermissionToDone({ what }));
};

const scriptWords = (code: string) => {
  if (/\bemail\.\w+_draft\s*\(/.test(code)) {
    return step(words.stepsDraftEmailDoing, words.stepsDraftEmailDone);
  }
  if (/\bemail\.update\s*\(/.test(code)) {
    return step(words.stepsUpdateEmailDoing, words.stepsUpdateEmailDone);
  }
  if (/\bemail\.fetch_attachments\s*\(/.test(code)) {
    return step(words.stepsGetAttachmentsDoing, words.stepsGetAttachmentsDone);
  }
  if (/\bemail\.\w+\s*\(/.test(code)) {
    return step(words.stepsCheckEmailDoing, words.stepsCheckEmailDone);
  }
  if (/\bdocuments\.fetch\s*\(/.test(code)) {
    return step(words.stepsGetFilesDoing, words.stepsGetFilesDone);
  }
  if (/\bdocuments\.\w+\s*\(/.test(code)) {
    return step(words.stepsCheckFilesDoing, words.stepsCheckFilesDone);
  }
  return step(words.stepsRunScriptDoing, words.stepsRunScriptDone, (count) =>
    words.stepsRunScriptTimes({ count }),
  );
};

export const toolWords = (name: string, args: unknown): ToolWords => {
  const arg = (key: string) => {
    const value = Predicate.hasProperty(args, key) ? args[key] : undefined;

    return typeof value === "string" ? value : "";
  };

  switch (name) {
    case "workspace__shell":
      return withCode(
        arg("command"),
        words.stepsRunCommandDoing,
        words.stepsRunCommandDone,
        words.stepsRunCommandOnce,
        words.stepsRunCommandTimes,
      );
    case "workspace__read":
      return withCode(
        arg("path"),
        words.stepsReadFileDoing,
        words.stepsReadFileDone,
        words.stepsReadFileOnce,
        words.stepsReadFileTimes,
      );
    case "workspace__watch":
      return withCode(
        arg("path"),
        words.stepsWatchVideoDoing,
        words.stepsWatchVideoDone,
        words.stepsWatchVideoOnce,
        words.stepsWatchVideoTimes,
      );
    case "workspace__write":
      return withCode(
        arg("path"),
        words.stepsWriteFileDoing,
        words.stepsWriteFileDone,
        words.stepsWriteFileOnce,
        words.stepsWriteFileTimes,
      );
    case "workspace__edit":
      return withCode(
        arg("path"),
        words.stepsEditFileDoing,
        words.stepsEditFileDone,
        words.stepsEditFileOnce,
        words.stepsEditFileTimes,
      );
    case "web__fetch":
      return withCode(
        arg("url"),
        words.stepsReadPageDoing,
        words.stepsReadPageDone,
        words.stepsReadPageOnce,
        words.stepsReadPageTimes,
      );
    case "browser__open":
      return withCode(
        arg("url"),
        words.stepsOpenPageDoing,
        words.stepsOpenPageDone,
        words.stepsOpenPageOnce,
        words.stepsOpenPageTimes,
      );
    case "browser__act":
      return step(words.stepsUsePageDoing, words.stepsUsePageDone, (count) =>
        words.stepsUsePageTimes({ count }),
      );
    case "browser__hand_over":
      return step(words.stepsHandOverPageDoing, words.stepsHandOverPageDone);
    case "web__search":
      return withCode(
        arg("objective"),
        words.stepsSearchWebDoing,
        words.stepsSearchWebDone,
        words.stepsSearchWebOnce,
        words.stepsSearchWebTimes,
        words.stepsSearchWebTwice,
      );
    case "outputs__grep":
      return withCode(
        arg("pattern"),
        words.stepsSearchOutputDoing,
        words.stepsSearchOutputDone,
        words.stepsSearchOutputOnce,
        words.stepsSearchOutputTimes,
        words.stepsSearchOutputTwice,
      );
    case "codemode":
      return scriptWords(arg("code"));
    case "settings__connect":
      return connectWords(arg("service"));
    case "settings__disconnect":
      return disconnectWords(arg("service"), arg("account"));
    case "settings__request_permission":
      return permissionWords(arg("permission"));
    case "settings__invite_person": {
      const invited = { name: arg("name") };

      return step(words.stepsInviteDoing(invited), words.stepsInviteDone(invited));
    }
    case "schedule__create_script":
    case "schedule__create_automation": {
      const automation = { name: arg("name") };

      return step(words.stepsSetUpDoing(automation), words.stepsSetUpDone(automation));
    }
    case "calendar__create_event": {
      const event = { title: arg("title") };

      return {
        doing: words.stepsAddEventDoing(event),
        done: words.stepsAddEventDone(event),
        once: words.stepsAddEventOnce,
        several: (count) => words.stepsAddEventTimes({ count }),
      };
    }
    case "appearance__update":
      return step(words.stepsChangeAppearanceDoing, words.stepsChangeAppearanceDone);
    case "change_setting":
    case "settings__update":
      return step(words.stepsChangeSettingDoing, words.stepsChangeSettingDone, (count) =>
        words.stepsChangeSettingTimes({ count }),
      );
    case "thread__reply":
      return step(words.stepsAnswerInThreadDoing, words.stepsAnswerInThreadDone, (count) =>
        words.stepsAnswerInThreadTimes({ count }),
      );
    case "thread__send_message":
      return step(words.stepsSendMessageDoing, words.stepsSendMessageDone, (count) =>
        words.stepsSendMessageTimes({ count }),
      );
    case "schedule__create_event_reminder":
    case "schedule__create_reminder":
      return step(words.stepsSetReminderDoing, words.stepsSetReminderDone, (count) =>
        words.stepsSetReminderTimes({ count }),
      );
    case "calendar__update_event":
      return step(words.stepsChangeEventDoing, words.stepsChangeEventDone, (count) =>
        words.stepsChangeEventTimes({ count }),
      );
    case "calendar__delete_event":
      return step(words.stepsDeleteEventDoing, words.stepsDeleteEventDone, (count) =>
        words.stepsDeleteEventTimes({ count }),
      );
    case "settings__add_sign_in":
      return step(words.stepsAddSignInDoing, words.stepsAddSignInDone);
    case "settings__show_sign_ins":
      return step(words.stepsShowSignInsDoing, words.stepsShowSignInsDone);
    case "settings__show_models":
      return step(words.stepsShowModelsDoing, words.stepsShowModelsDone);
    case "machines__add":
      return step(words.stepsAddMachineDoing, words.stepsAddMachineDone);
    case "machines__list":
      return step(words.stepsCheckMachinesDoing, words.stepsCheckMachinesDone);
    case "settings__check_server":
      return step(words.stepsCheckServerDoing, words.stepsCheckServerDone);
    case "machines__rename":
      return step(words.stepsRenameMachineDoing, words.stepsRenameMachineDone);
    case "machines__share":
      return step(words.stepsShareMachineDoing, words.stepsShareMachineDone);
    case "machines__remove":
      return step(words.stepsRemoveMachineDoing, words.stepsRemoveMachineDone);
    case "credentials__request":
      return step(words.stepsRequestCredentialsDoing, words.stepsRequestCredentialsDone);
    case "credentials__list":
      return step(words.stepsListCredentialsDoing, words.stepsListCredentialsDone);
    case "credentials__remove":
      return step(words.stepsRemoveCredentialDoing, words.stepsRemoveCredentialDone);
    case "snapshots__list":
      return step(words.stepsCheckProgramsDoing, words.stepsCheckProgramsDone);
    case "snapshots__change":
      return step(words.stepsChangeProgramsDoing, words.stepsChangeProgramsDone);
    case "thread__fetch_files":
      return step(words.stepsGetFilesDoing, words.stepsGetFilesDone);
    case "images__generate":
      return step(words.stepsGenerateImageDoing, words.stepsGenerateImageDone, (count) =>
        words.stepsGenerateImageTimes({ count }),
      );
    case "thread__send_files":
      return step(words.stepsSendFilesDoing, words.stepsSendFilesDone);
    case "thread__transcribe":
      return step(words.stepsTranscribeDoing, words.stepsTranscribeDone);
    case "notes__save":
      return step(words.stepsRememberDoing, words.stepsRememberDone);
    case "notes__search":
      return step(words.stepsRecallDoing, words.stepsRecallDone);
    case "email__compose":
      return step(words.stepsWriteEmailDoing, words.stepsWriteEmailDone);
    case "calendar__compose_invitation":
    case "calendar__add_guests":
      return step(words.stepsWriteInvitationDoing, words.stepsWriteInvitationDone);
    case "thread__send_card":
      return step(words.stepsSendCardDoing, words.stepsSendCardDone);
    case "thread__update_card":
      return step(words.stepsUpdateCardDoing, words.stepsUpdateCardDone);
    case "thread__show_card":
      return step(words.stepsShowCardDoing, words.stepsShowCardDone);
    case "email__search":
    case "email__read":
      return step(words.stepsCheckEmailDoing, words.stepsCheckEmailDone);
    case "documents__search":
    case "documents__read":
      return step(words.stepsCheckFilesDoing, words.stepsCheckFilesDone);
    case "thread__close_card":
      return step(words.stepsCloseCardDoing, words.stepsCloseCardDone);
    case "current_time":
      return step(words.stepsCheckTimeDoing, words.stepsCheckTimeDone);
    case "settings__read":
      return step(words.stepsCheckSettingsDoing, words.stepsCheckSettingsDone);
    case "schedule__update_event_reminder":
    case "schedule__update_reminder":
      return step(words.stepsChangeReminderDoing, words.stepsChangeReminderDone);
    case "thread__hold_message":
      return step(words.stepsHoldMessageDoing, words.stepsHoldMessageDone);
    case "schedule__look_again":
      return step(words.stepsLookAgainDoing, words.stepsLookAgainDone);
    case "schedule__cancel_look":
      return step(words.stepsCancelLookDoing, words.stepsCancelLookDone);
    case "schedule__list":
      return step(words.stepsCheckSetUpDoing, words.stepsCheckSetUpDone);
    case "schedule__update_automation":
    case "schedule__update_script":
      return step(words.stepsChangeSetUpDoing, words.stepsChangeSetUpDone);
    case "schedule__delete":
      return step(words.stepsDeleteSetUpDoing, words.stepsDeleteSetUpDone);
    case "calendar__list_events":
      return step(words.stepsCheckCalendarDoing, words.stepsCheckCalendarDone);
    case "calendar__list_calendars":
      return step(words.stepsCheckCalendarsDoing, words.stepsCheckCalendarsDone);
    case "calendar__answer_invitation":
      return step(words.stepsAnswerInvitationDoing, words.stepsAnswerInvitationDone);
    case "calendar__set_main":
      return step(words.stepsSetMainCalendarDoing, words.stepsSetMainCalendarDone);
    case "calendar__share":
      return step(words.stepsShareCalendarDoing, words.stepsShareCalendarDone);
    case "thread__stop_sharing": {
      const group = arg("group");

      return step(words.stepsStopSharingDoing({ group }), words.stepsStopSharingDone({ group }));
    }
    case "history__query":
      return step(words.stepsLookThroughHistoryDoing, words.stepsLookThroughHistoryDone);
    case "appearance__read":
    case "skill__read":
      return step(words.stepsReadSkillDoing, words.stepsReadSkillDone);
    case "nook__make": {
      const name = arg("nook");

      return step(words.stepsMakeNookDoing({ name }), words.stepsMakeNookDone({ name }));
    }
    case "nook__go_back": {
      const name = arg("nook");

      return !Predicate.hasProperty(args, "version")
        ? step(words.stepsNookVersionsDoing({ name }), words.stepsNookVersionsDone({ name }))
        : step(words.stepsGoBackNookDoing({ name }), words.stepsGoBackNookDone({ name }));
    }
    case "nook__update": {
      const [name, to] = [arg("nook"), arg("name")];

      if (to !== "") {
        return step(
          words.stepsRenameNookDoing({ name, to }),
          words.stepsRenameNookDone({ name, to }),
        );
      }
      if (arg("keep_updated") !== "") {
        return step(words.stepsKeepNookDoing({ name }), words.stepsKeepNookDone({ name }));
      }
      return arg("about") !== "" || arg("scene") !== ""
        ? step(words.stepsChangeNookDoing({ name }), words.stepsChangeNookDone({ name }))
        : step(words.stepsLeaveNookDoing({ name }), words.stepsLeaveNookDone({ name }));
    }
    case "nook__share": {
      const shared = { name: arg("nook"), person: arg("with") };

      return arg("level") === ""
        ? step(words.stepsUnshareNookDoing(shared), words.stepsUnshareNookDone(shared))
        : step(words.stepsShareNookDoing(shared), words.stepsShareNookDone(shared));
    }
    case "nook__delete": {
      const name = arg("nook");

      return step(words.stepsDeleteNookDoing({ name }), words.stepsDeleteNookDone({ name }));
    }
    case "nook__check":
      return step(words.stepsCheckNookDoing, words.stepsCheckNookDone, (count) =>
        words.stepsCheckNookTimes({ count }),
      );
    case "nook__look":
      return step(words.stepsLookAtNookDoing, words.stepsLookAtNookDone, (count) =>
        words.stepsLookAtNookTimes({ count }),
      );
    case "nook__publish":
      return step(words.stepsPublishNookDoing, words.stepsPublishNookDone);
    case "nook__ask":
      return step(words.stepsAskAboutNookDoing, words.stepsAskAboutNookDone);
    case "outputs__read":
      return step(words.stepsReadOutputDoing, words.stepsReadOutputDone);
    default:
      return {
        doing: words.stepsUseToolDoing({ code: gap }),
        done: words.stepsUseToolDone({ code: gap }),
        code: name,
      };
  }
};
