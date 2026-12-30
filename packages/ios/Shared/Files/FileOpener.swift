import Foundation
import Observation

@Observable final class FileOpener {
  struct Viewing: Identifiable {
    let id: String
    let files: [SentFile]
    let first: Int
    let shape: CGFloat
  }

  var viewing: Viewing?
  var document: URL?
  private(set) var opening: String?
  private(set) var failed: String?
  @ObservationIgnored private var fetching: Task<Void, Never>?

  func open(_ file: SentFile, from source: FileSource) {
    if let hash = file.hash { open(hash) { try await source.fetch(file) } }
  }

  func open(_ file: TouchedFile, from source: FileSource) {
    open(file.event) { try await source.touched(file) }
  }

  func fetch(_ file: SentFile, from source: FileSource) async -> URL? {
    guard let hash = file.hash else { return nil }

    fetching?.cancel()
    opening = hash
    failed = nil
    let fetched = try? await source.fetch(file)
    if opening == hash { opening = nil }
    if fetched == nil && !Task.isCancelled { failed = hash }
    return Task.isCancelled ? nil : fetched
  }

  private func open(_ id: String, _ fetch: @escaping () async throws -> URL) {
    guard opening != id else { return }
    fetching?.cancel()

    viewing = nil
    opening = id
    failed = nil
    fetching = Task {
      let fetched = try? await fetch()
      guard !Task.isCancelled else { return }

      opening = nil
      document = fetched
      if fetched == nil { failed = id }
    }
  }
}
