import Foundation

nonisolated struct TouchedFile: Equatable {
  let thread: String
  let event: String
  let path: String
  var added: Int?
  var removed: Int?

  var name: String { path.lastPart }
}

nonisolated extension TouchedFile {
  init(_ touched: ThreadEvent.ToolFinished.Touched, in event: ThreadEvent) {
    self.init(
      thread: event.threadId, event: event.id, path: touched.path, added: touched.added,
      removed: touched.removed)
  }
}

nonisolated extension Step {
  enum Subject: Equatable {
    case search(String), page(String), readFile(String), wroteFile(String), editedFile(String)
    case command(String)

    init?(of tool: String, _ arguments: Arguments) {
      func some(_ name: String) -> String? { arguments[name].isBlank ? nil : arguments[name] }

      let subject: Self? =
        switch tool {
        case "web__search": some("objective").map(Self.search)
        case "web__fetch", "browser__open": some("url").map(Self.page)
        case "workspace__read": some("path").map(Self.readFile)
        case "workspace__write": some("path").map(Self.wroteFile)
        case "workspace__edit": some("path").map(Self.editedFile)
        case "workspace__shell": some("command").map(Self.command)
        default: nil
        }
      guard let subject else { return nil }
      self = subject
    }
  }

  var title: String {
    switch subject {
    case .search(let what): what.uppercasedFirst
    case .page(let url): pages?.first?.shownTitle ?? ThreadEvent.Page(url: url).shownTitle
    case .readFile(let path), .wroteFile(let path), .editedFile(let path): path.lastPart
    case .command(let command): command.trimmed
    case nil:
      if case .tool(let words, let state) = kind {
        (state == .done || state == .failed ? words.done : words.doing)
          .replacing(ToolWords.gap, with: words.code ?? "").trimmed.uppercasedFirst
      } else {
        ""
      }
    }
  }

  var fact: String? {
    typealias Words = LocalizedStringResource.Words
    guard case .tool(_, let state) = kind else { return nil }

    let words: LocalizedStringResource? =
      switch state {
      case .asked, .running: nil
      case .waiting: Words.stepStatesWaiting
      case .stopped: Words.stepStatesStopped
      case .skipped: Words.stepStatesSkipped
      case .failed: isPage ? Words.stepFactsDidNotLoad : Words.stepStatesFailed
      case .done:
        switch subject {
        case .search:
          pages.map {
            $0.isEmpty ? Words.stepFactsNothingFound : Words.stepFactsPagesFound(count: $0.count)
          }
        case .readFile: Words.stepFactsRead
        case .wroteFile: Words.stepFactsWritten
        case .editedFile: changed
        case .page, .command, nil: nil
        }
      }
    return words.map { String(words: $0).uppercasedFirst } ?? (state == .done ? site : nil)
  }

  var page: URL? {
    guard case .page(let url) = subject else { return nil }
    return ThreadEvent.Page(url: pages?.first?.url ?? url).address
  }

  private var isPage: Bool { if case .page = subject { true } else { false } }

  private var site: String? {
    guard isPage, let page = pages?.first, page.title != nil else { return nil }
    return page.site
  }

  private var changed: LocalizedStringResource {
    typealias Words = LocalizedStringResource.Words
    let added = file?.added ?? 0
    let removed = file?.removed ?? 0

    return switch (added > 0, removed > 0) {
    case (true, true) where added == removed: Words.stepFactsChanged(count: added)
    case (true, true):
      Words.stepFactsBoth(
        added: String(words: Words.stepFactsAdded(count: added)),
        removed: String(words: Words.stepFactsRemoved(count: removed)))
    case (true, false): Words.stepFactsAdded(count: added)
    case (false, true): Words.stepFactsRemoved(count: removed)
    case (false, false): Words.stepFactsEdited
    }
  }
}

nonisolated extension [Step] {
  var titled: [Step] {
    let found = flatMap { $0.pages ?? [] }

    return map { step in
      guard step.pages == nil, case .page(let url) = step.subject,
        let page = found.first(where: { $0.url == url })
      else { return step }
      var step = step
      step.pages = [page]
      return step
    }
  }

  func otherPages(from search: Step) -> [ThreadEvent.Page] {
    guard case .search = search.subject else { return [] }
    let own = Set(
      flatMap { step -> [String] in
        guard case .page(let url) = step.subject else { return [] }
        return [url] + (step.pages ?? []).map(\.url)
      })
    var listed = Set<String>()

    return (search.pages ?? []).filter { !own.contains($0.url) && listed.insert($0.url).inserted }
  }
}

nonisolated extension ThreadEvent.Page {
  var address: URL? {
    guard let address = URL(string: url), ["http", "https"].contains(address.scheme?.lowercased())
    else { return nil }
    return address
  }

  var site: String? {
    address?.host().map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
  }

  var shownTitle: String {
    if let title, !title.isBlank { return title.trimmed }
    guard let site, let path = address?.path(), path != "/" else { return site ?? url }
    return site + path
  }
}

nonisolated extension String {
  fileprivate var lastPart: String {
    split(whereSeparator: { "/\\".contains($0) }).last.map(String.init) ?? self
  }
}
