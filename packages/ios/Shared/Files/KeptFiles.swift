import Foundation
import UniformTypeIdentifiers

final class KeptFiles {
  private let directory: URL
  private var isForgotten = false

  static let own = KeptFiles(directory: ThisDevice.caches.appending(path: "files"))

  init(directory: URL) {
    self.directory = directory
  }

  func place(for file: SentFile, hash: String) -> URL {
    directory.appending(path: hash).appending(path: file.nameOnDisk)
  }

  func place(for file: TouchedFile) -> URL {
    let named = SentFile(mediaType: "text/plain", name: file.name)

    return directory.appending(path: file.event).appending(path: named.nameOnDisk)
  }

  func has(_ place: URL) -> Bool {
    FileManager.default.fileExists(atPath: place.path(percentEncoded: false))
  }

  func keep(_ fetched: URL, at place: URL) throws {
    defer { try? FileManager.default.removeItem(at: fetched) }
    guard !isForgotten else { throw CancellationError() }

    try FileManager.default.createDirectory(
      at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
    if !has(place) { try FileManager.default.moveItem(at: fetched, to: place) }
  }

  func replace(_ fetched: URL, at place: URL) throws -> URL {
    if !isForgotten { try? FileManager.default.removeItem(at: place) }
    try keep(fetched, at: place)
    return place
  }

  func startOver() -> KeptFiles {
    isForgotten = true
    try? FileManager.default.removeItem(at: directory)
    Aside.empty()
    return KeptFiles(directory: directory)
  }
}

nonisolated extension SentFile {
  var nameOnDisk: String {
    let name = shownName.replacing(#/[\/\0]/#, with: "_")
    let isUsable = ![".", ".."].contains(name) && name.utf8.count < 200
    let usable = isUsable ? name : "File"

    let isKnown = usable.split(separator: ".").dropFirst().last.flatMap {
      UTType(filenameExtension: String($0))
    }?.isDeclared
    guard isKnown != true, let ending = UTType(mimeType: mediaType)?.preferredFilenameExtension
    else { return usable }
    return "\(usable).\(ending)"
  }
}
