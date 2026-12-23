import QuickLook
import SwiftUI

@Observable final class FileOpener {
  struct Viewing: Identifiable {
    let id: String
    let files: [SentFile]
    let first: Int
  }

  var viewing: Viewing?
  var document: URL?
  private(set) var opening: String?
  private(set) var failed: String?

  func open(_ file: SentFile, from source: FileSource) {
    guard let hash = file.hash, opening != hash else { return }

    opening = hash
    failed = nil
    Task {
      let fetched = try? await source.fetch(file)
      guard opening == hash else { return }

      opening = nil
      document = fetched
      if fetched == nil { failed = hash }
    }
  }
}

struct OpensFiles: ViewModifier {
  @Environment(FileShelf.self) private var shelf
  @State private var opener = FileOpener()
  @Namespace private var space

  func body(content: Content) -> some View {
    content
      .environment(opener)
      .environment(\.pictureSpace, space)
      .fullScreenCover(item: $opener.viewing) { viewing in
        PictureViewer(files: viewing.files, first: viewing.first)
          .navigationTransition(.zoom(sourceID: viewing.id, in: space))
      }
      .quickLookPreview($opener.document)
      .onChange(of: opener.viewing?.id) { _, viewing in
        if viewing == nil { shelf.audio.stop() } else { shelf.audio.pause() }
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
