nonisolated struct ToolWords: Equatable {
  struct Tally: Equatable {
    let one: String
    let some: String?

    init(_ one: String, _ some: String? = nil) {
      self.one = one
      self.some = some
    }

    func words(for count: Int) -> String {
      guard count > 1, let some else { return one }

      return
        some
        .replacing("%times", with: count == 2 ? "twice" : "\(count) times")
        .replacing("%", with: String(count))
    }
  }

  let doing: String
  let did: String
  let code: String?
  let tally: Tally

  init(_ doing: String, _ did: String, code: String? = nil, tally: Tally? = nil) {
    self.doing = doing
    self.did = did
    self.code = code
    self.tally = tally ?? Tally(did.lowercasedFirst)
  }

  init(for tool: String, _ arguments: Arguments) {
    self =
      switch tool {
      case "workspace__shell":
        Self(
          "Running", "Ran", code: arguments["command"],
          tally: Tally("ran a command", "ran % commands"))
      case "workspace__read":
        Self(
          "Reading", "Read", code: arguments["path"], tally: Tally("read a file", "read % files"))
      case "workspace__write":
        Self(
          "Writing", "Wrote", code: arguments["path"], tally: Tally("wrote a file", "wrote % files")
        )
      case "workspace__edit":
        Self(
          "Editing", "Edited", code: arguments["path"],
          tally: Tally("edited a file", "edited % files"))
      case "thread__fetch_files": Self("Getting your files", "Got your files")
      case "thread__transcribe": Self("Transcribing audio", "Transcribed audio")
      case "web__fetch":
        Self(
          "Fetching", "Fetched", code: arguments["url"],
          tally: Tally("fetched a page", "fetched % pages"))
      case "web__search":
        Self(
          "Searching the web for", "Searched the web for", code: arguments["objective"],
          tally: Tally("searched the web", "searched the web %times"))
      case "settings__connect": Self(connecting: arguments["service"])
      case "machines__add": Self("Adding a machine", "Added a machine")
      case "settings__connect_ios": Self("Connecting the Lumkin app", "Connected the Lumkin app")
      case "settings__show_sign_ins":
        Self("Finding where you're signed in", "Showed where you're signed in")
      case "settings__invite_person":
        Self("Inviting \(arguments["name"])", "Invited \(arguments["name"])")
      case "machines__list": Self("Checking your machines", "Checked your machines")
      case "machines__rename": Self("Renaming a machine", "Renamed a machine")
      case "machines__remove": Self("Removing a machine", "Removed a machine")
      case "thread__close_card": Self("Closing a card", "Closed a card")
      case "settings__disconnect":
        Self(disconnecting: arguments["service"], account: arguments["account"])
      case "settings__request_permission": Self(permission: arguments["permission"])
      case "codemode": Self(running: arguments["code"])
      case "current_time": Self("Checking the time", "Checked the time")
      case "settings__read":
        Self(
          "Checking your settings", "Checked your settings",
          tally: Tally("checked your settings", "checked your settings"))
      case "change_setting", "settings__update":
        Self(
          "Changing a setting", "Changed a setting",
          tally: Tally("changed a setting", "changed % settings"))
      case "thread__reply":
        Self(
          "Answering in a thread", "Answered in a thread",
          tally: Tally("answered in a thread", "answered in % threads"))
      case "schedule__create_event_reminder", "schedule__create_reminder":
        Self(
          "Setting a reminder", "Set a reminder", tally: Tally("set a reminder", "set % reminders"))
      case "schedule__update_event_reminder", "schedule__update_reminder":
        Self("Changing a reminder", "Changed a reminder")
      case "schedule__create_automation":
        Self("Setting up \(arguments["name"])", "Set up \(arguments["name"])")
      case "schedule__list": Self("Checking what's set up", "Checked what's set up")
      case "schedule__update_automation": Self("Changing what's set up", "Changed what's set up")
      case "schedule__delete": Self("Deleting what was set up", "Deleted what was set up")
      case "calendar__create_event":
        Self(
          "Adding \(arguments["title"]) to your calendar",
          "Added \(arguments["title"]) to your calendar",
          tally: Tally("added an event", "added % events"))
      case "calendar__list_events": Self("Checking your calendar", "Checked your calendar")
      case "calendar__update_event":
        Self(
          "Changing an event", "Changed an event",
          tally: Tally("changed an event", "changed % events"))
      case "calendar__delete_event":
        Self(
          "Deleting an event", "Deleted an event",
          tally: Tally("deleted an event", "deleted % events"))
      case "calendar__list_calendars": Self("Checking your calendars", "Checked your calendars")
      case "calendar__answer_invitation": Self("Answering an invitation", "Answered an invitation")
      case "calendar__set_main":
        Self("Changing where new events go", "Changed where new events go")
      case "calendar__share":
        Self("Changing who sees a calendar", "Changed who sees a calendar")
      case "history__query": Self("Looking through your history", "Looked through your history")
      case "thread__send_files": Self("Sending files", "Sent files")
      case "thread__send_message":
        Self(
          "Sending a message", "Sent a message", tally: Tally("sent a message", "sent % messages"))
      case "outputs__read": Self("Reading the output", "Read the output")
      case "outputs__grep":
        Self(
          "Searching the output for", "Searched the output for", code: arguments["pattern"],
          tally: Tally("searched the output", "searched the output %times"))
      default: Self("Using", "Used", code: tool, tally: Tally("used \(tool)"))
      }
  }

  private init(connecting service: String) {
    self =
      switch service {
      case "model": Self("Connecting a model", "Connected a model")
      case "telegram": Self("Connecting Telegram", "Connected Telegram")
      case "transcription": Self("Turning on transcription", "Turned on transcription")
      case "files": Self("Choosing where files are kept", "Chose where files are kept")
      case "search": Self("Getting more web searches", "Got more web searches")
      default: Self("Connecting Google", "Connected Google")
      }
  }

  private init(disconnecting service: String, account: String) {
    if service == "transcription" {
      self.init("Turning off transcription", "Turned off transcription")
      return
    }
    let provider = service == "model" ? account : service
    let what =
      switch service {
      case "search": "Parallel"
      case "telegram": "Telegram"
      default:
        connectionNames[provider].map { "your \($0)\(provider.hasSuffix("_api") ? " key" : "")" }
          ?? (service == "model" ? "a model" : account.isEmpty ? "Google" : account)
      }
    self.init("Disconnecting \(what)", "Disconnected \(what)")
  }

  private init(permission: String) {
    let what = permissionNames[permission].map { "permission to \($0)" } ?? "permission"
    self.init("Getting \(what)", "Got \(what)")
  }

  private init(running code: String) {
    if code.contains(/\bemail\.\w+_draft\s*\(/) {
      self.init("Drafting an email", "Drafted an email")
    } else if code.contains(/\bemail\.update\s*\(/) {
      self.init("Updating email", "Updated email")
    } else if code.contains(/\bemail\.fetch_attachments\s*\(/) {
      self.init("Getting attachments", "Got attachments")
    } else if code.contains(/\bemail\.\w+\s*\(/) {
      self.init("Checking email", "Checked email")
    } else {
      self.init(
        "Running a script", "Ran a script", tally: Tally("ran a script", "ran % scripts"))
    }
  }
}

nonisolated let connectionNames = [
  "claude_plan": "Claude plan",
  "chatgpt_plan": "ChatGPT plan",
  "anthropic_api": "Anthropic API",
  "openai_api": "OpenAI API",
]

nonisolated private let permissionNames = [
  "read_email": "read email",
  "write_drafts": "write drafts",
  "organize_email": "tidy email",
  "read_calendars": "see calendars",
  "change_events": "change events",
]

nonisolated extension Connected {
  var words: String? {
    switch kind {
    case "model": provider.map { "Connected \(connectionNames[$0] ?? "a model")" }
    case "google":
      account.map { name in
        "Connected \(name)" + (without.map { ", without \($0.joined(separator: " or "))" } ?? "")
      }
    case "permission":
      if let account, let name = permission.flatMap({ permissionNames[$0] }) {
        "Lumkin can \(name) in \(account)"
      } else {
        nil
      }
    case "telegram": account.map { "Connected @\($0)" }
    case "search": "Connected Parallel"
    case "transcription": "Turned on transcription"
    case "machine": name.map { "Added \($0)" }
    case "ios": "Connected the Lumkin app"
    case "large-files": "Turned on big files"
    case "files":
      switch did {
      case "moved": "Moved your files"
      case "deleted-old": "Deleted the old copies"
      default: "Changed the bucket's key"
      }
    case "invite": name.map { "\($0) joined" }
    default: nil
    }
  }
}
