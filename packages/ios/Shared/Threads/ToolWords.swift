import Foundation

nonisolated struct ToolWords: Equatable {
  typealias Words = LocalizedStringResource.Words

  static let gap = "\u{FFFC}"

  let doing: String
  let done: String
  var code: String?
  private let once: String
  private let several: (@Sendable (Int) -> LocalizedStringResource)?

  init(
    _ doing: LocalizedStringResource, _ done: LocalizedStringResource, code: String? = nil,
    once: LocalizedStringResource? = nil,
    several: (@Sendable (Int) -> LocalizedStringResource)? = nil
  ) {
    self.init(
      String(words: doing), String(words: done), code: code,
      once: once.map { String(words: $0) }, several: several)
  }

  init(
    _ doing: String, _ done: String, code: String? = nil, once: String? = nil,
    several: (@Sendable (Int) -> LocalizedStringResource)? = nil
  ) {
    self.doing = doing
    self.done = done
    self.code = code
    self.once = once ?? Self.plain(done, code)
    self.several = several
  }

  static func == (one: Self, other: Self) -> Bool {
    one.doing == other.doing && one.done == other.done && one.code == other.code
  }

  var plainDone: String { Self.plain(done, code) }

  func inSummary(_ state: Step.State) -> String {
    let step = Self.plain(doing, code)

    return switch state {
    case .skipped: String(words: Words.summarySkipped(step: step))
    case .waiting: String(words: Words.summaryAsked(step: step))
    case .running: step
    default: once
    }
  }

  func inSummary(_ state: Step.State, times count: Int) -> String {
    guard count > 1, let several, ![.skipped, .waiting, .running].contains(state) else {
      return inSummary(state)
    }
    return String(words: several(count))
  }

  private static func plain(_ text: String, _ code: String?) -> String {
    text.replacing(gap, with: code ?? "").trimmed
  }
}

nonisolated extension ToolWords {
  init(for tool: String, _ arguments: Arguments) {
    self =
      switch tool {
      case "workspace__shell":
        Self(
          Words.stepsRunCommandDoing(code: Self.gap), Words.stepsRunCommandDone(code: Self.gap),
          code: arguments["command"], once: Words.stepsRunCommandOnce,
          several: Words.stepsRunCommandTimes)
      case "workspace__read":
        Self(
          Words.stepsReadFileDoing(code: Self.gap), Words.stepsReadFileDone(code: Self.gap),
          code: arguments["path"], once: Words.stepsReadFileOnce, several: Words.stepsReadFileTimes)
      case "workspace__watch":
        Self(
          Words.stepsWatchVideoDoing(code: Self.gap), Words.stepsWatchVideoDone(code: Self.gap),
          code: arguments["path"], once: Words.stepsWatchVideoOnce,
          several: Words.stepsWatchVideoTimes)
      case "workspace__write":
        Self(
          Words.stepsWriteFileDoing(code: Self.gap), Words.stepsWriteFileDone(code: Self.gap),
          code: arguments["path"], once: Words.stepsWriteFileOnce,
          several: Words.stepsWriteFileTimes)
      case "workspace__edit":
        Self(
          Words.stepsEditFileDoing(code: Self.gap), Words.stepsEditFileDone(code: Self.gap),
          code: arguments["path"], once: Words.stepsEditFileOnce, several: Words.stepsEditFileTimes)
      case "web__fetch":
        Self(
          Words.stepsReadPageDoing(code: Self.gap), Words.stepsReadPageDone(code: Self.gap),
          code: arguments["url"], once: Words.stepsReadPageOnce, several: Words.stepsReadPageTimes)
      case "browser__open":
        Self(
          Words.stepsOpenPageDoing(code: Self.gap), Words.stepsOpenPageDone(code: Self.gap),
          code: arguments["url"], once: Words.stepsOpenPageOnce, several: Words.stepsOpenPageTimes)
      case "browser__act":
        Self(Words.stepsUsePageDoing, Words.stepsUsePageDone, several: Words.stepsUsePageTimes)
      case "browser__hand_over":
        Self(Words.stepsHandOverPageDoing, Words.stepsHandOverPageDone)
      case "web__search":
        Self(
          Words.stepsSearchWebDoing(code: Self.gap), Words.stepsSearchWebDone(code: Self.gap),
          code: arguments["objective"], once: Words.stepsSearchWebOnce,
          several: { $0 == 2 ? Words.stepsSearchWebTwice : Words.stepsSearchWebTimes(count: $0) })
      case "outputs__grep":
        Self(
          Words.stepsSearchOutputDoing(code: Self.gap), Words.stepsSearchOutputDone(code: Self.gap),
          code: arguments["pattern"], once: Words.stepsSearchOutputOnce,
          several: {
            $0 == 2 ? Words.stepsSearchOutputTwice : Words.stepsSearchOutputTimes(count: $0)
          })
      case "codemode": Self(running: arguments["code"])
      case "settings__connect": Self(connecting: arguments["service"])
      case "settings__disconnect":
        Self(disconnecting: arguments["service"], account: arguments["account"])
      case "settings__request_permission": Self(permission: arguments["permission"])
      case "settings__invite_person":
        Self(
          Words.stepsInviteDoing(name: arguments["name"]),
          Words.stepsInviteDone(name: arguments["name"]))
      case "schedule__create_automation", "schedule__create_script":
        Self(
          Words.stepsSetUpDoing(name: arguments["name"]),
          Words.stepsSetUpDone(name: arguments["name"]))
      case "calendar__create_event":
        Self(
          Words.stepsAddEventDoing(title: arguments["title"]),
          Words.stepsAddEventDone(title: arguments["title"]), once: Words.stepsAddEventOnce,
          several: Words.stepsAddEventTimes)
      case "appearance__update":
        Self(Words.stepsChangeAppearanceDoing, Words.stepsChangeAppearanceDone)
      case "change_setting", "settings__update":
        Self(
          Words.stepsChangeSettingDoing, Words.stepsChangeSettingDone,
          several: Words.stepsChangeSettingTimes)
      case "thread__reply":
        Self(
          Words.stepsAnswerInThreadDoing, Words.stepsAnswerInThreadDone,
          several: Words.stepsAnswerInThreadTimes)
      case "thread__send_message":
        Self(
          Words.stepsSendMessageDoing, Words.stepsSendMessageDone,
          several: Words.stepsSendMessageTimes)
      case "schedule__create_event_reminder", "schedule__create_reminder":
        Self(
          Words.stepsSetReminderDoing, Words.stepsSetReminderDone,
          several: Words.stepsSetReminderTimes)
      case "calendar__update_event":
        Self(
          Words.stepsChangeEventDoing, Words.stepsChangeEventDone,
          several: Words.stepsChangeEventTimes)
      case "calendar__delete_event":
        Self(
          Words.stepsDeleteEventDoing, Words.stepsDeleteEventDone,
          several: Words.stepsDeleteEventTimes)
      case "settings__add_sign_in":
        Self(Words.stepsAddSignInDoing, Words.stepsAddSignInDone)
      case "settings__show_sign_ins":
        Self(Words.stepsShowSignInsDoing, Words.stepsShowSignInsDone)
      case "settings__show_models":
        Self(Words.stepsShowModelsDoing, Words.stepsShowModelsDone)
      case "machines__add":
        Self(Words.stepsAddMachineDoing, Words.stepsAddMachineDone)
      case "machines__list":
        Self(Words.stepsCheckMachinesDoing, Words.stepsCheckMachinesDone)
      case "machines__rename":
        Self(Words.stepsRenameMachineDoing, Words.stepsRenameMachineDone)
      case "machines__share":
        Self(Words.stepsShareMachineDoing, Words.stepsShareMachineDone)
      case "machines__remove":
        Self(Words.stepsRemoveMachineDoing, Words.stepsRemoveMachineDone)
      case "credentials__request":
        Self(Words.stepsRequestCredentialsDoing, Words.stepsRequestCredentialsDone)
      case "credentials__list":
        Self(Words.stepsListCredentialsDoing, Words.stepsListCredentialsDone)
      case "credentials__remove":
        Self(Words.stepsRemoveCredentialDoing, Words.stepsRemoveCredentialDone)
      case "snapshots__list":
        Self(Words.stepsCheckProgramsDoing, Words.stepsCheckProgramsDone)
      case "snapshots__change":
        Self(Words.stepsChangeProgramsDoing, Words.stepsChangeProgramsDone)
      case "thread__fetch_files":
        Self(Words.stepsGetFilesDoing, Words.stepsGetFilesDone)
      case "images__generate":
        Self(
          Words.stepsGenerateImageDoing, Words.stepsGenerateImageDone,
          several: Words.stepsGenerateImageTimes)
      case "thread__send_files":
        Self(Words.stepsSendFilesDoing, Words.stepsSendFilesDone)
      case "thread__transcribe":
        Self(Words.stepsTranscribeDoing, Words.stepsTranscribeDone)
      case "notes__save":
        Self(Words.stepsRememberDoing, Words.stepsRememberDone)
      case "notes__search":
        Self(Words.stepsRecallDoing, Words.stepsRecallDone)
      case "email__compose":
        Self(Words.stepsWriteEmailDoing, Words.stepsWriteEmailDone)
      case "calendar__compose_invitation", "calendar__add_guests":
        Self(Words.stepsWriteInvitationDoing, Words.stepsWriteInvitationDone)
      case "thread__send_card":
        Self(Words.stepsSendCardDoing, Words.stepsSendCardDone)
      case "thread__update_card":
        Self(Words.stepsUpdateCardDoing, Words.stepsUpdateCardDone)
      case "thread__show_card":
        Self(Words.stepsShowCardDoing, Words.stepsShowCardDone)
      case "email__search", "email__read":
        Self(Words.stepsCheckEmailDoing, Words.stepsCheckEmailDone)
      case "documents__search", "documents__read":
        Self(Words.stepsCheckFilesDoing, Words.stepsCheckFilesDone)
      case "thread__close_card":
        Self(Words.stepsCloseCardDoing, Words.stepsCloseCardDone)
      case "current_time":
        Self(Words.stepsCheckTimeDoing, Words.stepsCheckTimeDone)
      case "settings__read":
        Self(Words.stepsCheckSettingsDoing, Words.stepsCheckSettingsDone)
      case "settings__check_server":
        Self(Words.stepsCheckServerDoing, Words.stepsCheckServerDone)
      case "schedule__update_event_reminder", "schedule__update_reminder":
        Self(Words.stepsChangeReminderDoing, Words.stepsChangeReminderDone)
      case "thread__hold_message":
        Self(Words.stepsHoldMessageDoing, Words.stepsHoldMessageDone)
      case "schedule__look_again":
        Self(Words.stepsLookAgainDoing, Words.stepsLookAgainDone)
      case "schedule__cancel_look":
        Self(Words.stepsCancelLookDoing, Words.stepsCancelLookDone)
      case "schedule__list":
        Self(Words.stepsCheckSetUpDoing, Words.stepsCheckSetUpDone)
      case "schedule__update_automation", "schedule__update_script":
        Self(Words.stepsChangeSetUpDoing, Words.stepsChangeSetUpDone)
      case "schedule__delete":
        Self(Words.stepsDeleteSetUpDoing, Words.stepsDeleteSetUpDone)
      case "calendar__list_events":
        Self(Words.stepsCheckCalendarDoing, Words.stepsCheckCalendarDone)
      case "calendar__list_calendars":
        Self(Words.stepsCheckCalendarsDoing, Words.stepsCheckCalendarsDone)
      case "calendar__answer_invitation":
        Self(Words.stepsAnswerInvitationDoing, Words.stepsAnswerInvitationDone)
      case "calendar__set_main":
        Self(Words.stepsSetMainCalendarDoing, Words.stepsSetMainCalendarDone)
      case "calendar__share":
        Self(Words.stepsShareCalendarDoing, Words.stepsShareCalendarDone)
      case "thread__stop_sharing":
        Self(
          Words.stepsStopSharingDoing(group: arguments["group"]),
          Words.stepsStopSharingDone(group: arguments["group"]))
      case "history__query":
        Self(Words.stepsLookThroughHistoryDoing, Words.stepsLookThroughHistoryDone)
      case "appearance__read", "skill__read":
        Self(Words.stepsReadSkillDoing, Words.stepsReadSkillDone)
      case "nook__make":
        Self(
          Words.stepsMakeNookDoing(name: arguments["nook"]),
          Words.stepsMakeNookDone(name: arguments["nook"]))
      case "nook__go_back":
        arguments["version"].isEmpty
          ? Self(
            Words.stepsNookVersionsDoing(name: arguments["nook"]),
            Words.stepsNookVersionsDone(name: arguments["nook"]))
          : Self(
            Words.stepsGoBackNookDoing(name: arguments["nook"]),
            Words.stepsGoBackNookDone(name: arguments["nook"]))
      case "nook__update" where !arguments["name"].isEmpty:
        Self(
          Words.stepsRenameNookDoing(name: arguments["nook"], to: arguments["name"]),
          Words.stepsRenameNookDone(name: arguments["nook"], to: arguments["name"]))
      case "nook__update" where !arguments["keep_updated"].isEmpty:
        Self(
          Words.stepsKeepNookDoing(name: arguments["nook"]),
          Words.stepsKeepNookDone(name: arguments["nook"]))
      case "nook__update" where !arguments["about"].isEmpty || !arguments["scene"].isEmpty:
        Self(
          Words.stepsChangeNookDoing(name: arguments["nook"]),
          Words.stepsChangeNookDone(name: arguments["nook"]))
      case "nook__update":
        Self(
          Words.stepsLeaveNookDoing(name: arguments["nook"]),
          Words.stepsLeaveNookDone(name: arguments["nook"]))
      case "nook__share":
        arguments["level"].isEmpty
          ? Self(
            Words.stepsUnshareNookDoing(name: arguments["nook"], person: arguments["with"]),
            Words.stepsUnshareNookDone(name: arguments["nook"], person: arguments["with"]))
          : Self(
            Words.stepsShareNookDoing(name: arguments["nook"], person: arguments["with"]),
            Words.stepsShareNookDone(name: arguments["nook"], person: arguments["with"]))
      case "nook__delete":
        Self(
          Words.stepsDeleteNookDoing(name: arguments["nook"]),
          Words.stepsDeleteNookDone(name: arguments["nook"]))
      case "nook__check":
        Self(
          Words.stepsCheckNookDoing, Words.stepsCheckNookDone, several: Words.stepsCheckNookTimes)
      case "nook__look":
        Self(
          Words.stepsLookAtNookDoing, Words.stepsLookAtNookDone, several: Words.stepsLookAtNookTimes
        )
      case "nook__publish":
        Self(Words.stepsPublishNookDoing, Words.stepsPublishNookDone)
      case "nook__ask":
        Self(Words.stepsAskAboutNookDoing, Words.stepsAskAboutNookDone)
      case "outputs__read":
        Self(Words.stepsReadOutputDoing, Words.stepsReadOutputDone)
      default:
        Self(
          Words.stepsUseToolDoing(code: Self.gap), Words.stepsUseToolDone(code: Self.gap),
          code: tool)
      }
  }

  private init(connecting service: String) {
    self =
      switch service {
      case "model": Self(Words.stepsConnectModelDoing, Words.stepsConnectModelDone)
      case "images": Self(Words.stepsSetUpImagesDoing, Words.stepsSetUpImagesDone)
      case "telegram": Self(connecting: Words.servicesTelegram)
      case "browser": Self(connecting: Words.servicesBrowser)
      case "whatsapp": Self(connecting: Words.servicesWhatsapp)
      case "transcription":
        Self(Words.stepsTurnOnTranscriptionDoing, Words.stepsTurnOnTranscriptionDone)
      case "files": Self(Words.stepsChooseFileStoreDoing, Words.stepsChooseFileStoreDone)
      case "backups": Self(Words.stepsSetUpBackupsDoing, Words.stepsSetUpBackupsDone)
      case "notifications":
        Self(Words.stepsSetUpNotificationsDoing, Words.stepsSetUpNotificationsDone)
      case "search": Self(Words.stepsGetMoreSearchesDoing, Words.stepsGetMoreSearchesDone)
      default: Self(connecting: Words.servicesGoogle)
      }
  }

  private init(connecting service: LocalizedStringResource) {
    let name = String(words: service)

    self.init(Words.stepsConnectDoing(name: name), Words.stepsConnectDone(name: name))
  }

  private init(disconnecting service: String, account: String) {
    let provider = service == "model" ? account : service

    if FailureWords.providers.contains(provider) {
      let service = String(words: FailureWords.service(of: provider))

      self =
        provider.hasSuffix("_plan")
        ? Self(
          Words.stepsDisconnectPlanDoing(service: service),
          Words.stepsDisconnectPlanDone(service: service))
        : Self(
          Words.stepsDisconnectKeyDoing(service: service),
          Words.stepsDisconnectKeyDone(service: service))
      return
    }
    self =
      switch service {
      case "model": Self(Words.stepsDisconnectModelDoing, Words.stepsDisconnectModelDone)
      case "transcription":
        Self(Words.stepsTurnOffTranscriptionDoing, Words.stepsTurnOffTranscriptionDone)
      case "backups": Self(Words.stepsTurnOffBackupsDoing, Words.stepsTurnOffBackupsDone)
      case "search": Self(disconnecting: String(words: Words.servicesSearch))
      case "browser": Self(disconnecting: String(words: Words.servicesBrowser))
      case "telegram": Self(disconnecting: String(words: Words.servicesTelegram))
      case "whatsapp": Self(disconnecting: String(words: Words.servicesWhatsapp))
      default:
        Self(disconnecting: account.isEmpty ? String(words: Words.servicesGoogle) : account)
      }
  }

  private init(disconnecting name: String) {
    self.init(Words.stepsDisconnectDoing(name: name), Words.stepsDisconnectDone(name: name))
  }

  private init(permission: String) {
    guard let what = permissionWords(permission) else {
      self.init(Words.stepsGetPermissionDoing, Words.stepsGetPermissionDone)
      return
    }
    self.init(
      Words.stepsGetPermissionToDoing(what: what), Words.stepsGetPermissionToDone(what: what))
  }

  private init(running code: String) {
    if code.contains(/\bemail\.\w+_draft\s*\(/) {
      self.init(Words.stepsDraftEmailDoing, Words.stepsDraftEmailDone)
    } else if code.contains(/\bemail\.update\s*\(/) {
      self.init(Words.stepsUpdateEmailDoing, Words.stepsUpdateEmailDone)
    } else if code.contains(/\bemail\.fetch_attachments\s*\(/) {
      self.init(Words.stepsGetAttachmentsDoing, Words.stepsGetAttachmentsDone)
    } else if code.contains(/\bemail\.\w+\s*\(/) {
      self.init(Words.stepsCheckEmailDoing, Words.stepsCheckEmailDone)
    } else if code.contains(/\bdocuments\.fetch\s*\(/) {
      self.init(Words.stepsGetFilesDoing, Words.stepsGetFilesDone)
    } else if code.contains(/\bdocuments\.\w+\s*\(/) {
      self.init(Words.stepsCheckFilesDoing, Words.stepsCheckFilesDone)
    } else {
      self.init(
        Words.stepsRunScriptDoing, Words.stepsRunScriptDone, several: Words.stepsRunScriptTimes)
    }
  }
}

nonisolated private func permissionWords(_ permission: String) -> String? {
  typealias Words = LocalizedStringResource.Words

  let what: LocalizedStringResource? =
    switch permission {
    case "read_email": Words.permissionsReadEmail
    case "write_drafts": Words.permissionsWriteDrafts
    case "organize_email": Words.permissionsOrganizeEmail
    case "read_calendars": Words.permissionsReadCalendars
    case "change_events": Words.permissionsChangeEvents
    case "read_files": Words.permissionsReadFiles
    default: nil
    }
  return what.map { String(words: $0) }
}

nonisolated extension Connected {
  private typealias Words = LocalizedStringResource.Words

  var words: String? { said.map { String(words: $0) } }

  private var said: LocalizedStringResource? {
    switch kind {
    case "model": provider.map(connectedModel)
    case "google": account.map(connectedGoogle)
    case "permission":
      if let account, let what = permission.flatMap(permissionWords) {
        Words.connectedPermission(what: what, account: account)
      } else {
        nil
      }
    case "google-drive": Words.connectedGoogleDrive
    case "telegram": account.map { Words.stepsConnectDone(name: "@\($0)") }
    case "whatsapp": Words.stepsConnectDone(name: String(words: Words.servicesWhatsapp))
    case "search": Words.stepsConnectDone(name: String(words: Words.servicesSearch))
    case "browser": Words.stepsConnectDone(name: String(words: Words.servicesBrowser))
    case "transcription": Words.stepsTurnOnTranscriptionDone
    case "machine": name.map { Words.connectedMachine(name: $0) }
    case "ios": Words.connectedApp
    case "device": device.map { Words.connectedDevice(device: $0.name) }
    case "large-files": Words.connectedLargeFiles
    case "notifications": Words.stepsSetUpNotificationsDone
    case "files":
      switch did {
      case "moved": Words.connectedMovedFiles
      case "deleted-old": Words.connectedDeletedOldFiles
      default: Words.connectedChangedFilesKey
      }
    case "backups":
      did == "turned-on" ? Words.connectedBackups : Words.connectedChangedBackups
    case "invite": name.map { Words.connectedPerson(name: $0) }
    case "credentials":
      if let names, let name = names.first, names.count == 1 {
        Words.connectedCredential(name: name)
      } else {
        Words.stepsRequestCredentialsDone
      }
    default: nil
    }
  }

  private func connectedModel(_ provider: String) -> LocalizedStringResource {
    guard FailureWords.providers.contains(provider) else { return Words.stepsConnectModelDone }
    let service = String(words: FailureWords.service(of: provider))

    return provider.hasSuffix("_plan")
      ? Words.connectedPlan(service: service) : Words.connectedApi(service: service)
  }

  private func connectedGoogle(_ account: String) -> LocalizedStringResource {
    let without = without ?? []

    return if without.count > 1 {
      Words.connectedWithoutBoth(account: account)
    } else if without.contains("email") {
      Words.connectedWithoutEmail(account: account)
    } else if without.contains("calendars") {
      Words.connectedWithoutCalendars(account: account)
    } else {
      Words.stepsConnectDone(name: account)
    }
  }
}
