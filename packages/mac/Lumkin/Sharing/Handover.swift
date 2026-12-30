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
  var files: [File] = []
  let hasTooMany: Bool
  var hasLost = false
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

  @MainActor static func leave(_ shared: Shared, in folder: URL) async throws {
    let own = folder.appending(path: UUID().uuidString)
    var handover = Handover(words: shared.text, hasTooMany: shared.hasTooMany)

    try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
    for (index, file) in shared.files.enumerated() {
      do {
        let place = try await bring(file, to: own, as: "\(index)")
        handover.files.append(
          Handover.File(place: place, name: file.name, type: file.type, isPhoto: file.isPhoto))
      } catch {
        handover.hasLost = true
      }
    }
    try JSONEncoder().encode(handover)
      .write(to: own.appending(path: contents), options: .atomic)
  }

  @MainActor private static func bring(
    _ file: PickedFile, to own: URL, as index: String
  ) async throws -> String {
    let brought = try await file.fetch()
    let place = "\(index)/\(brought.lastPathComponent)"

    try FileManager.default.createDirectory(
      at: own.appending(path: index), withIntermediateDirectories: false)
    try FileManager.default.moveItem(at: brought, to: own.appending(path: place))
    return place
  }
}
