import Foundation
import Security
import UniformTypeIdentifiers

nonisolated struct Handover: Codable {
  struct File: Codable {
    let place: String
    let name: String
    let type: UTType
    let isPhoto: Bool
  }

  let words: String
  let files: [File]
  let hasTooMany: Bool
}

nonisolated enum HandoverFolder {
  static let contents = "handover.json"

  static var own: URL? {
    let asked = SecTaskCreateFromSelf(nil).flatMap {
      SecTaskCopyValueForEntitlement($0, "com.apple.security.application-groups" as CFString, nil)
    }

    return (asked as? [String])?.first
      .flatMap(FileManager.default.containerURL(forSecurityApplicationGroupIdentifier:))?
      .appending(path: "shared")
  }

  @MainActor static func leave(_ shared: Shared, in folder: URL) async throws -> UUID {
    let id = UUID()
    let own = folder.appending(path: id.uuidString)
    var files: [Handover.File] = []

    do {
      try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
      for (index, file) in shared.files.enumerated() {
        let brought = try await file.fetch()
        let place = "\(index)/\(brought.lastPathComponent)"

        try FileManager.default.createDirectory(
          at: own.appending(path: "\(index)"), withIntermediateDirectories: false)
        try FileManager.default.moveItem(at: brought, to: own.appending(path: place))
        files.append(
          Handover.File(place: place, name: file.name, type: file.type, isPhoto: file.isPhoto))
      }
      let handover = Handover(words: shared.text, files: files, hasTooMany: shared.hasTooMany)
      try JSONEncoder().encode(handover).write(to: own.appending(path: contents))
      return id
    } catch {
      try? FileManager.default.removeItem(at: own)
      throw error
    }
  }
}
