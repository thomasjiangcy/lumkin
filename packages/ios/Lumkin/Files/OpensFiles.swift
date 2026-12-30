import QuickLook
import SwiftUI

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
