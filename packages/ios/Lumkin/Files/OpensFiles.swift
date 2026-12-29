import QuickLook
import SwiftUI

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

  private func open(_ id: String, _ fetch: @escaping () async throws -> URL) {
    guard opening != id else { return }
    fetching?.cancel()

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

struct OpensFiles: ViewModifier {
  var goal: Goal?

  @Environment(FileShelf.self) private var shelf
  @State private var opener = FileOpener()
  @Namespace private var space

  func body(content: Content) -> some View {
    content
      .environment(opener)
      .environment(\.pictureSpace, space)
      .fullScreenCover(item: $opener.viewing) { viewing in
        PictureViewer(files: viewing.files, first: viewing.first, shape: viewing.shape)
          .navigationTransition(.zoom(sourceID: viewing.id, in: space))
      }
      .quickLookPreview($opener.document)
      .onChange(of: goal) {
        guard goal != nil else { return }

        opener.viewing = nil
        opener.document = nil
      }
      .onChange(of: opener.viewing != nil || opener.document != nil) { _, isOpen in
        if !isOpen {
          shelf.audio.stop()
        } else {
          shelf.audio.pause()
          shelf.audio.beforePlaying()
        }
      }
  }
}

extension EnvironmentValues {
  @Entry var pictureSpace: Namespace.ID?
}

extension View {
  @ViewBuilder func grows(from id: String, in space: Namespace.ID?) -> some View {
    if let space { matchedTransitionSource(id: id, in: space) } else { self }
  }
}
