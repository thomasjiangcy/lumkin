import AppKit
import QuickLookUI
import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Taken {
  var draft = ""
  var files: [PickedFile] = []
  var problem: String?
}

private struct Box: View {
  @Bindable var taken: Taken
  let attached: Int

  var body: some View {
    Dock(
      writing: Writing(
        draft: $taken.draft,
        attached: (0..<attached).map { Attached(id: "\($0)", name: "packing.txt") },
        attaching: Attaching(add: { taken.files += $0 }, say: { taken.problem = $0 })),
      label: "Write to Lumkin", isOffline: false, ground: .bg)
  }
}

private struct Sent: View {
  let files: [SentFile]
  let goal: Goal?

  var body: some View {
    PictureGrid(files: files).modifier(OpensFiles(goal: goal))
  }
}

private func file(_ name: String) throws -> URL {
  let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
  try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  let place = folder.appending(path: name)
  try Data("Boots".utf8).write(to: place)
  return place
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct TakingFilesTests {
  private let taken = Taken()
  private let clipboard = NSPasteboard(name: .init("lumkin-test-\(UUID().uuidString)"))
  private let dot = drawn(CGSize(width: 4, height: 4)) ?? Data()

  private func paste(attached: Int = 0) async throws -> Bool {
    defer { clipboard.releaseGlobally() }
    let window = try shown(VStack { Box(taken: taken, attached: attached) })
    try await until("It's ready to type") { window.firstResponder is TypingView }
    return try #require(window.firstResponder as? TypingView).take(clipboard)
  }

  @Test func attachesACopiedPicture() async throws {
    clipboard.setData(dot, forType: .png)
    #expect(clipboard.hasFiles)
    #expect(try await paste())
    let picture = try #require(taken.files.first)
    #expect(picture.isPhoto)
    let place = try await picture.fetch()
    #expect(place.pathExtension == "png")
    #expect(try Data(contentsOf: place) == dot)
  }

  @Test func attachesFilesCopiedInFinder() async throws {
    clipboard.writeObjects([try file("list.csv") as NSURL, try file("plan.pdf") as NSURL])
    #expect(clipboard.hasFiles)
    #expect(try await paste())
    #expect(taken.files.map(\.name) == ["list.csv", "plan.pdf"])
    #expect(try await Data(contentsOf: taken.files[0].fetch()) == Data("Boots".utf8))
  }

  @Test func pastesWordsAsWordsEvenWithAPictureOfThem() async throws {
    clipboard.setData(dot, forType: .png)
    clipboard.setString("Boots", forType: .string)
    #expect(!clipboard.hasFiles)
    #expect(try await !paste())
    #expect(taken.files.isEmpty)
  }

  @Test func attachesThePictureAndNotItsLink() async throws {
    clipboard.setString("https://example.com/dot.png", forType: .URL)
    clipboard.setString("https://example.com/dot.png", forType: .string)
    clipboard.setData(dot, forType: .png)
    #expect(try await paste())
    #expect(taken.files.map(\.type) == [.png])
  }

  @Test func attachesNoMoreThanFit() async throws {
    clipboard.writeObjects(try (0..<3).map { try file("\($0).txt") as NSURL })
    #expect(try await paste(attached: 8))
    #expect(taken.files.map(\.name) == ["0.txt", "1.txt"])
    #expect(taken.problem == Attachments.tooMany)
  }

  @Test func opensThePicturePressedBesideTheOthers() async throws {
    let kept = KeptFiles.some()
    let sent = (0..<3).map {
      SentFile(hash: "\($0)", mediaType: "image/png", name: "dusk \($0).png")
    }
    for file in sent {
      let place = URL.temporaryDirectory.appending(path: UUID().uuidString)
      try dot.write(to: place)
      try kept.keep(place, at: kept.place(for: file, hash: try #require(file.hash)))
    }
    let shelf = FileShelf(source: .lumkin(.nowhere, kept: kept))
    let window = try shown(Sent(files: sent, goal: nil).environment(shelf))

    try await until("The pictures show") { window.button("dusk 1.png") != nil }
    try window.press("dusk 1.png")
    try await until("All three are there") {
      QLPreviewPanel.sharedPreviewPanelExists() && QLPreviewPanel.shared().isVisible
        && QLPreviewPanel.shared().dataSource?.numberOfPreviewItems(in: .shared()) == 3
    }
    #expect(
      QLPreviewPanel.shared().currentPreviewItem?.previewItemURL?.lastPathComponent == "dusk 1.png")
    QLPreviewPanel.shared().close()
    try await until("It's closed") { !QLPreviewPanel.shared().isVisible }
  }
}
