import AVFoundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct AddButton: View {
  let size: CGFloat
  let room: Int
  let attaching: Attaching

  @State private var picksPhotos = false
  @State private var picksFiles = false
  @State private var takesPhoto = false
  @State private var photos: [PhotosPickerItem] = []

  var body: some View {
    Menu {
      Button(.Words.filesPhotos, image: .image) { picksPhotos = true }
      if Camera.isThere { Button(.Words.filesCamera, image: .camera, action: openCamera) }
      Button(.Words.filesFiles, image: .folder) { picksFiles = true }
    } label: {
      Icon(image: .plus, size: 20)
        .foregroundStyle(.ink2)
        .frame(width: size, height: size)
        .contentShape(.rect.inset(by: -.space6))
    }
    .menuOrder(.fixed)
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
    .fullScreenCover(isPresented: $takesPhoto) {
      Camera { attaching.add([$0]) }.ignoresSafeArea()
    }
  }

  private func openCamera() {
    Task {
      if await AVCaptureDevice.requestAccess(for: .video) {
        takesPhoto = true
      } else {
        attaching.say(String(localized: .Words.accountAllowCamera))
      }
    }
  }
}
