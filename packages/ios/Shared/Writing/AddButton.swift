import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct AddButton<More: View>: View {
  let size: CGFloat
  let room: Int
  let attaching: Attaching
  @ViewBuilder let more: More

  @State private var picksPhotos = false
  @State private var picksFiles = false
  @State private var photos: [PhotosPickerItem] = []

  var body: some View {
    Menu {
      Button(.Words.filesPhotos, image: .image) { picksPhotos = true }
      more
      Button(.Words.filesFiles, image: .folder) { picksFiles = true }
    } label: {
      Icon(image: .plus, size: 20)
        .foregroundStyle(.ink2)
        .frame(width: size, height: size)
        .contentShape(.rect.inset(by: -.space6))
    }
    .menuOrder(.fixed)
    .menuIndicator(.hidden)
    .buttonStyle(.plain)
    .accessibilityLabel(.Words.filesAdd)
    .photosPicker(
      isPresented: $picksPhotos, selection: $photos, maxSelectionCount: room,
      selectionBehavior: .ordered, matching: .any(of: [.images, .videos]),
      preferredItemEncoding: .compatible
    )
    .onChange(of: photos) {
      guard !photos.isEmpty else { return }

      attaching.add(photos.map(PickedFile.init))
      photos = []
    }
    .fileImporter(
      isPresented: $picksFiles, allowedContentTypes: [.item], allowsMultipleSelection: true
    ) { picked in
      if let files = try? picked.get() { attaching.add(files.map(PickedFile.init(file:))) }
    }
  }
}

extension AddButton where More == EmptyView {
  init(size: CGFloat, room: Int, attaching: Attaching) {
    self.init(size: size, room: room, attaching: attaching) { EmptyView() }
  }
}
