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
      case "shell":
        Self(
          "Running", "Ran", code: arguments["command"],
          tally: Tally("ran a command", "ran % commands"))
      case "read_file":
        Self(
          "Reading", "Read", code: arguments["path"], tally: Tally("read a file", "read % files"))
      case "write_file":
        Self(
          "Writing", "Wrote", code: arguments["path"], tally: Tally("wrote a file", "wrote % files")
        )
      case "edit_file":
        Self(
          "Editing", "Edited", code: arguments["path"],
          tally: Tally("edited a file", "edited % files"))
      case "fetch_email_files": Self("Opening an email's files", "Opened an email's files")
      case "fetch_files": Self("Getting your files", "Got your files")
      case "transcribe": Self("Transcribing audio", "Transcribed audio")
      case "web_fetch":
        Self(
          "Fetching", "Fetched", code: arguments["url"],
          tally: Tally("fetched a page", "fetched % pages"))
      case "web_search":
        Self(
          "Searching the web for", "Searched the web for", code: arguments["objective"],
          tally: Tally("searched the web", "searched the web %times"))
      case "connect": Self(connecting: arguments["service"])
      case "add_machine": Self("Adding a machine", "Added a machine")
      case "connect_ios": Self("Connecting the Lumkin app", "Connected the Lumkin app")
      case "show_sign_ins":
        Self("Finding where you're signed in", "Showed where you're signed in")
      case "invite_person":
        Self("Inviting \(arguments["name"])", "Invited \(arguments["name"])")
      case "list_machines": Self("Checking your machines", "Checked your machines")
      case "rename_machine": Self("Renaming a machine", "Renamed a machine")
      case "remove_machine": Self("Removing a machine", "Removed a machine")
      case "close_card": Self("Closing a card", "Closed a card")
      case "disconnect":
        Self(disconnecting: arguments["service"], account: arguments["account"])
      case "codemode": Self(running: arguments["code"])
      case "current_time": Self("Checking the time", "Checked the time")
      case "change_setting", "update_setting":
        Self(
          "Changing a setting", "Changed a setting",
          tally: Tally("changed a setting", "changed % settings"))
      case "reply_in_thread":
        Self(
          "Answering in a thread", "Answered in a thread",
          tally: Tally("answered in a thread", "answered in % threads"))
      case "create_event_reminder", "create_reminder":
        Self(
          "Setting a reminder", "Set a reminder", tally: Tally("set a reminder", "set % reminders"))
      case "update_event_reminder", "update_reminder":
        Self("Changing a reminder", "Changed a reminder")
      case "create_automation":
        Self("Setting up \(arguments["name"])", "Set up \(arguments["name"])")
      case "list_scheduled": Self("Checking what's set up", "Checked what's set up")
      case "update_automation": Self("Changing what's set up", "Changed what's set up")
      case "delete_scheduled": Self("Deleting what was set up", "Deleted what was set up")
      case "create_event":
        Self(
          "Adding \(arguments["title"]) to your calendar",
          "Added \(arguments["title"]) to your calendar",
          tally: Tally("added an event", "added % events"))
      case "list_events": Self("Checking your calendar", "Checked your calendar")
      case "update_event":
        Self(
          "Changing an event", "Changed an event",
          tally: Tally("changed an event", "changed % events"))
      case "delete_event":
        Self(
          "Deleting an event", "Deleted an event",
          tally: Tally("deleted an event", "deleted % events"))
      case "list_calendars": Self("Checking your calendars", "Checked your calendars")
      case "answer_invitation": Self("Answering an invitation", "Answered an invitation")
      case "set_main_calendar":
        Self("Changing where new events go", "Changed where new events go")
      case "share_calendar":
        Self("Changing who sees a calendar", "Changed who sees a calendar")
      case "query": Self("Looking through your history", "Looked through your history")
      case "send_files": Self("Sending files", "Sent files")
      case "send_message":
        Self(
          "Sending a message", "Sent a message", tally: Tally("sent a message", "sent % messages"))
      case "read_output": Self("Reading the output", "Read the output")
      case "grep_output":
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
    let what =
      switch service {
      case "search": "Parallel"
      case "telegram": "Telegram"
      default:
        connectionNames[service].map { "your \($0)\(service.hasSuffix("_api") ? " key" : "")" }
          ?? (account.isEmpty ? "Google" : account)
      }
    self.init("Disconnecting \(what)", "Disconnected \(what)")
  }

  private init(running code: String) {
    if code.contains(/\bgmail\.\w+\s*\(/) {
      self.init("Using Gmail", "Used Gmail")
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

nonisolated extension Connected {
  var words: String? {
    switch kind {
    case "model": provider.map { "Connected \(connectionNames[$0] ?? "a model")" }
    case "google": account.map { "Connected \($0)" }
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
