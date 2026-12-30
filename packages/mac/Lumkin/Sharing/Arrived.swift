import Foundation

struct Arrived {
  var words = ""
  let files: [PickedFile]
  var hasTooMany = false

  func add(to composer: Composer) {
    if !files.isEmpty { composer.attachments.add(files) }
    if hasTooMany { composer.attachments.say(Attachments.tooMany) }
    if !words.isBlank { composer.add(words) }
  }
}

extension HandoverFolder {
  nonisolated private static let isOld: TimeInterval = 60 * 60

  static func take(_ id: UUID, from folder: URL) throws -> Arrived {
    let own = folder.appending(path: id.uuidString)
    defer {
      try? FileManager.default.removeItem(at: own)
      forgetOld(in: folder)
    }
    let data = try Data(contentsOf: own.appending(path: contents))
    let handover = try JSONDecoder().decode(Handover.self, from: data)
    let files = try handover.files.map { file in
      let left = own.appending(path: file.place)
      let place = try placeAside(named: left.lastPathComponent)

      try FileManager.default.moveItem(at: left, to: place)
      return PickedFile(name: file.name, type: file.type, isPhoto: file.isPhoto) { place }
    }
    return Arrived(words: handover.words, files: files, hasTooMany: handover.hasTooMany)
  }

  nonisolated private static func forgetOld(in folder: URL) {
    let left = try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: [.creationDateKey])

    for each in left ?? [] {
      let made = try? each.resourceValues(forKeys: [.creationDateKey]).creationDate
      if let made, Date.now.timeIntervalSince(made) > isOld {
        try? FileManager.default.removeItem(at: each)
      }
    }
  }
}
