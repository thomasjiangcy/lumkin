import Foundation
import UIKit

@Observable final class Attachments {
  static let most = 10
  static let largest = 1024 * 1024 * 1024
  static var tooMany: String { String(words: .Words.filesTooMany(most: "\(most)")) }
  static var tooLarge: String { String(words: .Words.filesTooLarge(size: "1 GB")) }

  private(set) var shown: [Attached] = []
  private(set) var problem: String?

  @ObservationIgnored var changed: () -> Void = {}
  @ObservationIgnored private let source: FileSource
  @ObservationIgnored private var picked: [Attached.ID: PickedFile] = [:]
  @ObservationIgnored private var prepared: [Attached.ID: PreparedFile] = [:]
  @ObservationIgnored private var uploads: [Attached.ID: Task<Void, Never>] = [:]

  init(source: FileSource) {
    self.source = source
  }

  var files: [SentFile] { shown.compactMap(\.file) }

  var isUploading: Bool { shown.contains { $0.isUploading } }

  var isSettled: Bool { shown.allSatisfy { $0.state == .ready } }

  var hasTooMany: Bool { shown.count > Self.most }

  var canSend: Bool { !hasTooMany && isSettled }

  func add(_ files: [PickedFile]) {
    let room = max(Self.most - shown.count, 0)

    problem = files.count > room ? Self.tooMany : nil
    for file in files.prefix(room) {
      let id = UUID().uuidString

      picked[id] = file
      shown.append(
        Attached(
          id: id, name: file.name, isPicture: file.isPicture, isVideo: file.isVideo,
          state: .uploading(0)))
      retry(id)
    }
  }

  func add(_ file: SentFile) {
    shown.append(
      Attached(id: UUID().uuidString, name: file.shownName, about: file.about, file: file))
    changed()
  }

  func upload(_ prepared: PreparedFile) async throws -> SentFile {
    try await source.upload(prepared) { _ in }
  }

  func say(_ problem: String?) { self.problem = problem }

  func retry(_ id: Attached.ID) {
    guard let file = picked[id] else { return }

    update(id) { $0.state = .uploading(0) }
    uploads[id] = Task { await bring(file, as: id) }
  }

  func remove(_ id: Attached.ID) {
    uploads.removeValue(forKey: id)?.cancel()
    forget(id)
    shown.removeAll { $0.id == id }
    problem = hasTooMany ? Self.tooMany : nil
    changed()
  }

  func remove(_ files: [SentFile]) {
    for file in files {
      if let index = shown.firstIndex(where: { $0.file?.hash == file.hash }) {
        shown.remove(at: index)
      }
    }
  }

  func settle() async {
    while let upload = uploads.values.first { await upload.value }
  }

  func discard() {
    for file in shown { remove(file.id) }
  }

  func empty() {
    shown = []
    problem = nil
  }

  func giveBack(_ files: [SentFile]) {
    let returned = files.map { file in
      Attached(
        id: UUID().uuidString, name: file.shownName, about: file.about, isPicture: file.isPicture,
        isVideo: file.isVideo, file: file)
    }

    shown.insert(contentsOf: returned, at: 0)
    problem = hasTooMany ? Self.tooMany : nil
    for attached in returned where attached.isPicture {
      Task {
        guard let file = attached.file else { return }
        await show(try? source.picture(of: file, atLeast: 200), on: attached.id)
      }
    }
  }

  private func bring(_ picked: PickedFile, as id: Attached.ID) async {
    let awake = StaysAwake()
    defer {
      awake.end()
      uploads[id] = nil
      changed()
    }

    do {
      let prepared = try await prepare(picked, as: id)
      update(id) {
        $0.name = prepared.file.shownName
        $0.about = prepared.file.kindAndSize
      }
      guard (prepared.file.size ?? 0) <= Self.largest else { throw LumkinServer.Failure.tooLarge }
      if picked.isPicture {
        await show(
          try? picked.isVideo
            ? FileShelf.still(from: prepared.place, atLeast: 200)
            : FileShelf.read(prepared.place, atLeast: 200), on: id)
      }

      let sent = try await source.upload(prepared) { [weak self] done in
        self?.update(id) { if $0.isUploading { $0.state = .uploading(done) } }
      }
      update(id) {
        $0.file = sent
        $0.state = .ready
      }
      forget(id)
    } catch LumkinServer.Failure.tooLarge {
      fail(id, Self.tooLarge, canRetry: false)
    } catch is PickedFile.Lost {
      fail(id, String(words: .Words.filesNotAdded), canRetry: false)
    } catch {
      if !Task.isCancelled { fail(id, String(words: Self.why(error)), canRetry: true) }
    }
  }

  static func why(_ failure: any Error) -> LocalizedStringResource {
    switch failure {
    case LumkinServer.Failure.unexpected(status: 507): .Words.filesNoRoom
    case LumkinServer.Failure.unexpected(status: 503): .Words.filesCannotSaveAgain
    case URLError.notConnectedToInternet, URLError.dataNotAllowed,
      URLError.internationalRoamingOff, URLError.networkConnectionLost,
      URLError.cannotConnectToHost, URLError.cannotFindHost, URLError.timedOut:
      .Words.filesOfflineAgain
    default: .Words.filesUploadAgain
    }
  }

  private func prepare(_ file: PickedFile, as id: Attached.ID) async throws -> PreparedFile {
    if let prepared = prepared[id] { return prepared }

    let made = try await PreparedFile.make(from: file.fetch(), isPhoto: file.isPhoto)
    guard !Task.isCancelled else {
      made.discard()
      throw CancellationError()
    }
    prepared[id] = made
    return made
  }

  private func forget(_ id: Attached.ID) {
    picked[id] = nil
    prepared.removeValue(forKey: id)?.discard()
  }

  private func fail(_ id: Attached.ID, _ words: String, canRetry: Bool) {
    update(id) { $0.state = .failed(words, canRetry: canRetry) }
  }

  private func show(_ photo: UIImage?, on id: Attached.ID) {
    update(id) {
      $0.photo = photo
      $0.isPicture = photo != nil
    }
  }

  private func update(_ id: Attached.ID, _ change: (inout Attached) -> Void) {
    guard let index = shown.firstIndex(where: { $0.id == id }) else { return }
    change(&shown[index])
  }
}
