import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

struct Camera: UIViewControllerRepresentable {
  final class Taker: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private let took: (PickedFile) -> Void
    private let close: () -> Void

    init(took: @escaping (PickedFile) -> Void, close: @escaping () -> Void) {
      self.took = took
      self.close = close
    }

    func imagePickerController(
      _ picker: UIImagePickerController,
      didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      if let video = info[.mediaURL] as? URL {
        if let filmed = try? PickedFile(filmed: video) { took(filmed) }
      } else if let photo = info[.originalImage] as? UIImage {
        took(
          PickedFile(name: String(words: .Words.filesPhoto), type: .jpeg, isPhoto: true) {
            try await Self.write(photo)
          })
      }
      close()
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { close() }

    @concurrent private nonisolated static func write(_ photo: UIImage) async throws -> URL {
      let place = try placeAside(named: "Photo.jpg")

      guard let picture = photo.jpegData(compressionQuality: 0.85) else {
        throw CocoaError(.fileWriteUnknown)
      }
      try picture.write(to: place)
      return place
    }
  }

  static var isThere: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

  let took: (PickedFile) -> Void
  @Environment(\.dismiss) private var dismiss

  func makeCoordinator() -> Taker { Taker(took: took) { dismiss() } }

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let camera = UIImagePickerController()
    camera.sourceType = .camera
    camera.mediaTypes = [UTType.image.identifier, UTType.movie.identifier]
    camera.videoQuality = .typeHigh
    camera.videoMaximumDuration = 300
    camera.delegate = context.coordinator
    return camera
  }

  func updateUIViewController(_ camera: UIImagePickerController, context: Context) {}
}

struct TakesPhotos: ViewModifier {
  @Binding var isShown: Bool
  let attaching: Attaching

  func body(content: Content) -> some View {
    content.fullScreenCover(isPresented: $isShown) {
      Camera { attaching.add([$0]) }.ignoresSafeArea()
    }
  }
}

struct CameraButton: View {
  @Binding var isShown: Bool
  let attaching: Attaching

  var body: some View {
    if Camera.isThere { Button(.Words.filesCamera, image: .camera, action: open) }
  }

  private func open() {
    Task {
      if await AVCaptureDevice.requestAccess(for: .video) {
        isShown = true
      } else {
        attaching.say(String(words: .Words.accountAllowCamera))
      }
    }
  }
}
