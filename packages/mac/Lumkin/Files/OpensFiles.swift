import AVFoundation
import QuickLook
import SwiftUI

struct OpensFiles: ViewModifier {
  var goal: Goal?

  @Environment(FileShelf.self) private var shelf
  @State private var opener = FileOpener()
  @State private var shown: URL?
  @State private var places: [URL] = []

  func body(content: Content) -> some View {
    content
      .environment(opener)
      .quickLookPreview($opener.document)
      .quickLookPreview($shown, in: places)
      .task(id: opener.viewing?.id) { await show() }
      .onChange(of: shown) { if shown == nil { opener.viewing = nil } }
      .onChange(of: goal) {
        guard goal != nil else { return }

        opener.viewing = nil
        opener.document = nil
      }
      .onChange(of: shown != nil || opener.document != nil) { _, isOpen in
        guard isOpen else { return }

        shelf.audio.pause()
        shelf.audio.beforePlaying()
      }
  }

  private func show() async {
    guard let viewing = opener.viewing else {
      shown = nil
      places = []
      return
    }

    let pressed = viewing.files[viewing.first]
    guard let place = await opener.fetch(pressed, from: shelf.source) else {
      if !Task.isCancelled { opener.viewing = nil }
      return
    }
    places = [place]
    shown = place

    var fetched = [viewing.first: place]
    for index in viewing.files.indices where index != viewing.first {
      let file = viewing.files[index]
      guard !file.isVideo || shelf.source.asset(file)?.url.isFileURL == true,
        let place = try? await shelf.source.fetch(file), !Task.isCancelled
      else { continue }

      fetched[index] = place
      places = fetched.keys.sorted().compactMap { fetched[$0] }
    }
  }
}
