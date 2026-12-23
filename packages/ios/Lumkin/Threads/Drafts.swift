import Foundation

nonisolated struct Draft: Codable, Equatable {
  var text = ""
  var files: [SentFile] = []
  var tried: [SentMessage] = []
}

final class Drafts {
  private static let prefix = "draft-"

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

  func startOver() -> Drafts {
    isForgotten = true
    for key in store.dictionaryRepresentation().keys where key.hasPrefix(Self.prefix) {
      store.removeObject(forKey: key)
    }
    return Drafts(store: store)
  }
}
