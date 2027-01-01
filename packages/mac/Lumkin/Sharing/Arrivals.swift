import Foundation

final class Arrivals {
  private let folder: URL?
  private var dropped: [URL] = []

  init(folder: URL? = HandoverFolder.own) { self.folder = folder }

  func drop(_ files: [URL]) { dropped += files }

  func bring(to composer: Composer?) {
    guard let composer else { return }

    let shared = folder.map(HandoverFolder.takeAll) ?? []
    for each in [Arrived(files: dropped.map(PickedFile.init(file:)))] + shared {
      each.add(to: composer)
    }
    dropped = []
  }
}
