import Foundation

nonisolated struct Ask: Decodable {
  private typealias Words = LocalizedStringResource.Words

  struct Subject: Decodable {
    var kind: String?
    var account: String?
    var provider: String?
    var name: String?
  }

  struct Credential: Decodable {
    let name: String
    let asksFor: String
  }

  let id: String
  let kind: String
  var name: String?
  var to: Subject?
  var from: Subject?
  var what: Subject?
  var with: Subject?
  var permission: String?
  var credentials: [Credential]?
  var needs: String?
  var site: String?

  var card: OpenCard {
    let (mark, title) = about

    return OpenCard(
      id: id, mark: mark, title: String(words: title), needsPasskey: kind == "ios")
  }

  private var about: (OpenCard.Mark, LocalizedStringResource) {
    switch kind {
    case "model": (.flame, Words.cardsModel)
    case "images": (.image, Words.cardsImages)
    case "search": (.globe, Words.cardsSearch)
    case "browser": (.appWindow, Words.cardsBrowser)
    case "google": (.google, Words.cardsConnect(name: String(words: Words.servicesGoogle)))
    case "telegram": (.telegram, Words.cardsConnect(name: String(words: Words.servicesTelegram)))
    case "whatsapp":
      (.messageCircle, Words.cardsConnect(name: String(words: Words.servicesWhatsapp)))
    case "large-files": (.telegram, Words.cardsLargeFiles)
    case "transcription": (.audioLines, Words.cardsTranscription)
    case "files": (.hardDrive, Words.cardsFiles)
    case "backups": (.archive, Words.cardsBackups)
    case "notifications": (.bell, Words.cardsNotifications)
    case "machine": (.pcCase, Words.cardsMachine)
    case "ios": (.monitorSmartphone, Words.cardsAddSignIn)
    case "models": (.flame, Words.cardsModels)
    case "sign-ins": (.monitorSmartphone, Words.cardsSignIns)
    case "invite": (.userPlus, name.map { Words.cardsInvite(name: $0) } ?? Words.cardsUnknown)
    case "switch-model": Self.switching(to: to ?? Subject())
    case "disconnect": Self.disconnecting(from ?? Subject())
    case "share": Self.sharing(what ?? Subject(), with: with?.name)
    case "permission": (.google, Self.permission(permission ?? ""))
    case "google-drive": (.google, Words.googleDriveCardTitle)
    case "credentials": (.keyRound, Self.credentials(credentials ?? []))
    case "hand-over":
      (.appWindow, site.map { Self.step(needs ?? "", at: $0) } ?? Words.cardsUnknown)
    default: (.flame, Words.cardsUnknown)
    }
  }

  private static func step(_ needs: String, at site: String) -> LocalizedStringResource {
    switch needs {
    case "sign-in": Words.cardsSignInAt(site: site)
    case "code": Words.cardsEnterCodeAt(site: site)
    case "payment": Words.cardsPayAt(site: site)
    case "person-check": Words.cardsPersonCheckAt(site: site)
    default: Words.cardsStepAt(site: site)
    }
  }

  private static func credentials(_ wanted: [Credential]) -> LocalizedStringResource {
    guard let first = wanted.first else { return Words.cardsUnknown }

    if wanted.count > 1 {
      return Words.cardsCredentials(count: wanted.count)
    }
    return first.asksFor == "addresses"
      ? Words.cardsCredentialAddress(name: first.name)
      : Words.cardsCredential(name: first.name)
  }

  private static func switching(to model: Subject) -> (OpenCard.Mark, LocalizedStringResource) {
    let question =
      switch (model.name, OpenCard.name(of: model.provider)) {
      case (nil, let name?): Words.switchModelToYours(name: name)
      case ("", let name?): Words.switchModelToOwnModel(name: name)
      case (nil, nil), ("", nil): Words.switchModelUnknown
      case (let name?, _): Words.switchModelTo(name: name)
      }

    return (OpenCard.logo(of: model.provider), question)
  }

  private static func sharing(
    _ what: Subject, with who: String?
  ) -> (OpenCard.Mark, LocalizedStringResource) {
    switch (what.kind, what.name, who) {
    case ("calendar", let name?, let who?):
      (.calendarDays, Words.sharingCalendar(name: name, who: who))
    case ("nook", let name?, let who?): (.armchair, Words.sharingNook(name: name, who: who))
    default: (.flame, Words.cardsUnknown)
    }
  }

  private static func permission(_ asked: String) -> LocalizedStringResource {
    switch asked {
    case "read_email": Words.permissionCardReadEmail
    case "write_drafts": Words.permissionCardWriteDrafts
    case "organize_email": Words.permissionCardOrganizeEmail
    case "read_calendars": Words.permissionCardReadCalendars
    case "change_events": Words.permissionCardChangeEvents
    case "read_files": Words.permissionCardReadFiles
    default: Words.permissionCardUnknown
    }
  }

  private static func disconnecting(_ what: Subject) -> (OpenCard.Mark, LocalizedStringResource) {
    switch what.kind {
    case "google":
      (.google, what.account.map { Words.disconnectTitle(name: $0) } ?? Words.disconnectUnknown)
    case "model": (OpenCard.logo(of: what.provider), disconnecting(model: what.provider))
    case "search":
      (.parallel, Words.disconnectTitle(name: String(words: Words.servicesSearch)))
    case "browser":
      (.appWindow, Words.disconnectTitle(name: String(words: Words.servicesBrowser)))
    case "transcription": (.audioLines, Words.disconnectTranscription)
    case "backups": (.archive, Words.disconnectBackups)
    case "telegram":
      (
        .telegram,
        what.account.map { Words.disconnectTitle(name: "@\($0)") } ?? Words.disconnectUnknown
      )
    case "whatsapp":
      (.messageCircle, Words.disconnectTitle(name: String(words: Words.servicesWhatsapp)))
    case "machine":
      (.pcCase, what.name.map { Words.disconnectMachine(name: $0) } ?? Words.disconnectUnknown)
    case "credential":
      (.keyRound, what.name.map { Words.disconnectMachine(name: $0) } ?? Words.disconnectUnknown)
    default: (.flame, Words.disconnectUnknown)
    }
  }

  private static func disconnecting(model provider: String?) -> LocalizedStringResource {
    guard let provider, FailureWords.providers.contains(provider) else {
      return Words.disconnectUnknown
    }
    let service = String(words: FailureWords.service(of: provider))

    return provider.hasSuffix("_plan")
      ? Words.disconnectPlan(service: service) : Words.disconnectKey(service: service)
  }
}
