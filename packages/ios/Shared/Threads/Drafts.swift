import Foundation

nonisolated struct Draft: Codable, Equatable {
  var text = ""
  var files: [SentFile] = []
  var tried: [SentMessage] = []
}

nonisolated struct KeptReply: Codable, Equatable {
  let thread: String
  let message: SentMessage
}

final class Drafts {
  private static let prefix = "draft-"
  private static let replies = prefix + "replies"

  private let store: UserDefaults
  private var isForgotten = false

  init(store: UserDefaults) {
    self.store = store
  }

  func read(_ thread: String) -> Draft {
    guard let data = store.data(forKey: Self.prefix + thread) else { return Draft() }

    return (try? JSONDecoder().decode(Draft.self, from: data)) ?? Draft()
  }

  func save(_ draft: Draft, for thread: String) {
    guard !isForgotten else { return }

    let key = Self.prefix + thread

    if draft.text.isEmpty && draft.files.isEmpty {
      store.removeObject(forKey: key)
    } else {
      store.set(try? JSONEncoder().encode(draft), forKey: key)
    }
  }

  var replies: [KeptReply] {
    get {
      guard let data = store.data(forKey: Self.replies) else { return [] }

      return (try? JSONDecoder().decode([KeptReply].self, from: data)) ?? []
    }
    set {
      guard !isForgotten else { return }

      if newValue.isEmpty {
        store.removeObject(forKey: Self.replies)
      } else {
        store.set(try? JSONEncoder().encode(newValue), forKey: Self.replies)
      }
    }
  }

  func startOver() -> Drafts {
    isForgotten = true
    for key in store.dictionaryRepresentation().keys where key.hasPrefix(Self.prefix) {
      store.removeObject(forKey: key)
    }
    return Drafts(store: store)
  }
}
