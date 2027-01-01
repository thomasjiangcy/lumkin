import Foundation

struct Arrived {
  var words = ""
  var files: [PickedFile] = []
  var hasTooMany = false
  var hasLost = false

  func add(to composer: Composer) {
    if !files.isEmpty { composer.attachments.add(files) }
    if hasTooMany { composer.attachments.say(Attachments.tooMany) }
    if hasLost { composer.attachments.say(String(words: .Words.filesSomeNotAdded)) }
    if !words.isBlank { composer.add(words) }
  }
}

extension HandoverFolder {
  nonisolated private static let isOld: TimeInterval = 60 * 60

  static func takeAll(from folder: URL) -> [Arrived] {
    let left = try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: [.creationDateKey])

    return (left ?? []).sorted { made($0) < made($1) }.compactMap(take)
  }

  nonisolated private static func made(_ left: URL) -> Date {
    (try? left.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
  }

  private static func take(_ left: URL) -> Arrived? {
    guard FileManager.default.fileExists(atPath: left.appending(path: contents).path()) else {
      if Date.now.timeIntervalSince(made(left)) > isOld {
        try? FileManager.default.removeItem(at: left)
      }
      return nil
    }
    defer { try? FileManager.default.removeItem(at: left) }

    do {
      let data = try Data(contentsOf: left.appending(path: contents))
      let handover = try JSONDecoder().decode(Handover.self, from: data)
      let files = try handover.files.map { file in
        let kept = left.appending(path: file.place)
        let place = try placeAside(named: kept.lastPathComponent)

        try FileManager.default.moveItem(at: kept, to: place)
        return PickedFile(name: file.name, type: file.type, isPhoto: file.isPhoto) { place }
      }
      return Arrived(
        words: handover.words, files: files, hasTooMany: handover.hasTooMany,
        hasLost: handover.hasLost)
    } catch {
      return Arrived(hasLost: true)
    }
  }
}
