import CoreTransferable
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct PickedFile {
  struct Lost: Error {}

  let name: String
  let type: UTType
  var isPhoto = false
  let fetch: @MainActor () async throws -> URL

  var isPicture: Bool { type.conforms(to: .image) || isVideo }

  var isVideo: Bool { type.conforms(to: .movie) }
}

extension PickedFile {
  init(_ item: PhotosPickerItem) {
    let isVideo = item.supportedContentTypes.contains { $0.conforms(to: .movie) }

    self.init(
      name: String(words: isVideo ? .Words.filesVideo : .Words.filesPhoto),
      type: isVideo ? .movie : .image, isPhoto: true
    ) {
      guard let media = try await item.loadTransferable(type: PickedMedia.self) else {
        throw CocoaError(.fileReadUnknown)
      }
      return media.place
    }
  }

  init(file: URL) {
    self.init(
      name: file.lastPathComponent, type: UTType(filenameExtension: file.pathExtension) ?? .data
    ) {
      try await Self.copy(opened: file)
    }
  }

  init(filmed video: URL) throws {
    let place = try placeAside(named: "Video.\(video.pathExtension)")

    try FileManager.default.moveItem(at: video, to: place)
    self.init(name: String(words: .Words.filesVideo), type: .movie) { place }
  }

  init?(dropped item: NSItemProvider) {
    guard let type = item.fileType else { return nil }

    let arriving = Task { try await Self.copy(dropped: item, as: type) }
    self.init(
      name: item.suggestedName ?? String(words: .Words.filesFile), type: type,
      isPhoto: [.jpeg, .png, .heic, .heif].contains(type)
    ) {
      do { return try await arriving.value } catch { throw Lost() }
    }
  }

  @concurrent private nonisolated static func copy(opened file: URL) async throws -> URL {
    let isGuarded = file.startAccessingSecurityScopedResource()
    defer { if isGuarded { file.stopAccessingSecurityScopedResource() } }
    var copied = Result<URL, any Error> { throw CocoaError(.fileReadUnknown) }
    var failure: NSError?

    NSFileCoordinator().coordinate(readingItemAt: file, options: .forUploading, error: &failure) {
      opened in
      copied = Result { try copyAside(opened, named: opened.lastPathComponent) }
    }
    if let failure { throw failure }
    return try copied.get()
  }

  private static func copy(dropped item: NSItemProvider, as type: UTType) async throws -> URL {
    try await withCheckedThrowingContinuation { found in
      _ = item.loadFileRepresentation(for: type) { file, _, failure in
        found.resume(
          with: Result {
            guard let file else { throw failure ?? CocoaError(.fileReadUnknown) }
            return try copyAside(file, named: file.lastPathComponent)
          })
      }
    }
  }
}

nonisolated private struct PickedMedia: Transferable {
  let place: URL

  static var transferRepresentation: some TransferRepresentation {
    FileRepresentation(importedContentType: .movie) { try PickedMedia($0) }
    FileRepresentation(importedContentType: .image) { try PickedMedia($0) }
  }

  init(_ received: ReceivedTransferredFile) throws {
    place = try copyAside(received.file, named: received.file.lastPathComponent)
  }
}

extension NSItemProvider {
  var fileType: UTType? {
    let types = registeredContentTypes
    let isLink = types.contains { $0.conforms(to: .url) && !$0.conforms(to: .fileURL) }
    let isNamed = suggestedName != nil && !isLink
    guard isNamed || !types.contains(where: { $0.conforms(to: .plainText) }) else { return nil }

    return types.first {
      $0.conforms(to: .data) && !$0.conforms(to: .url) && (isNamed || !$0.conforms(to: .text))
    }
  }
}

nonisolated enum Aside {
  fileprivate static let directory = URL.temporaryDirectory.appending(path: "aside")

  static func empty() {
    try? FileManager.default.removeItem(at: directory)
  }
}

nonisolated func placeAside(named name: String) throws -> URL {
  let directory = Aside.directory.appending(path: UUID().uuidString)

  try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
  return directory.appending(path: name)
}

nonisolated private func copyAside(_ file: URL, named name: String) throws -> URL {
  let place = try placeAside(named: name)

  try FileManager.default.copyItem(at: file, to: place)
  return place
}
