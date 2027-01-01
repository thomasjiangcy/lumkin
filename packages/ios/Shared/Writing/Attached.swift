import CoreGraphics

struct Attached: Identifiable {
  enum State: Equatable {
    case ready
    case uploading(Double)
    case failed(String, canRetry: Bool)
  }

  let id: String
  var name: String
  var about = ""
  var photo: CGImage?
  var isPicture = false
  var isVideo = false
  var state = State.ready
  var file: SentFile?

  var isUploading: Bool {
    if case .uploading = state { true } else { false }
  }

  var hasFailed: Bool {
    if case .failed = state { true } else { false }
  }
}
