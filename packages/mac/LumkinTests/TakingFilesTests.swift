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

private final class Drag: NSObject, NSDraggingInfo {
  let draggingDestinationWindow: NSWindow?
  let draggingSourceOperationMask = NSDragOperation.copy
  let draggingLocation: NSPoint
  let draggedImageLocation = NSPoint.zero
  let draggedImage: NSImage? = nil
  let draggingPasteboard = NSPasteboard(name: .drag)
  let draggingSource: Any? = nil
  let draggingSequenceNumber = Int.random(in: 1000...9999)
  let springLoadingHighlight = NSSpringLoadingHighlight.none
  var draggingFormation = NSDraggingFormation.default
  var animatesToDestination = false
  var numberOfValidItemsForDrop = 1

  init(over window: NSWindow) {
    draggingDestinationWindow = window
    draggingLocation = NSPoint(x: window.frame.width / 2, y: window.frame.height / 2)
  }

  func slideDraggedImage(to place: NSPoint) {}

  func resetSpringLoading() {}

  func enumerateDraggingItems(
    options: NSDraggingItemEnumerationOptions, for view: NSView?, classes: [AnyClass],
    searchOptions: [NSPasteboard.ReadingOptionKey: Any],
    using block: (NSDraggingItem, Int, UnsafeMutablePointer<ObjCBool>) -> Void
  ) {}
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
    #expect(clipboard.mayHaveFiles)
    #expect(try await paste())
    let picture = try #require(taken.files.first)
    #expect(picture.isPhoto)
    let place = try await picture.fetch()
    #expect(place.pathExtension == "png")
    #expect(try Data(contentsOf: place) == dot)
  }

  @Test func attachesFilesCopiedInFinder() async throws {
    clipboard.writeObjects([try file("list.csv") as NSURL, try file("plan.pdf") as NSURL])
    #expect(clipboard.mayHaveFiles)
    #expect(try await paste())
    #expect(taken.files.map(\.name) == ["list.csv", "plan.pdf"])
    #expect(try await Data(contentsOf: taken.files[0].fetch()) == Data("Boots".utf8))
  }

  @Test func pastesWordsAsWordsEvenWithAPictureOfThem() async throws {
    clipboard.setData(dot, forType: .png)
    clipboard.setString("Boots", forType: .string)
    #expect(try await !paste())
    #expect(taken.files.isEmpty)
  }

  @Test(arguments: [
    ("https://example.com/dot.png", "https://example.com/dot.png"),
    ("https://example.com/%E6%B9%96.png", "https://example.com/湖.png"),
    ("https://example.com/dot.png", "\u{FFFC}\n"),
  ])
  func attachesThePictureAndNotItsLink(_ link: String, _ words: String) async throws {
    clipboard.setString(link, forType: .URL)
    clipboard.setString(words, forType: .string)
    clipboard.setData(dot, forType: .png)
    #expect(try await paste())
    #expect(taken.files.map(\.type) == [.png])
  }

  @Test func attachesTheFileBehindAnAlias() async throws {
    let real = try file("list.csv")
    let alias = real.deletingLastPathComponent().appending(path: "list alias")
    try URL.writeBookmarkData(
      real.bookmarkData(options: .suitableForBookmarkFile), to: alias)
    clipboard.writeObjects([alias as NSURL])
    #expect(try await paste())
    #expect(taken.files.map(\.name) == ["list.csv"])
  }

  @Test func attachesNoMoreThanFit() async throws {
    clipboard.writeObjects(try (0..<3).map { try file("\($0).txt") as NSURL })
    #expect(try await paste(attached: 8))
    #expect(taken.files.map(\.name) == ["0.txt", "1.txt"])
    #expect(taken.problem == Attachments.tooMany)
  }

  @Test func attachesFilesAndFoldersDroppedOnTheColumn() async throws {
    let window = try shown(
      Color.clear.modifier(
        TakesDrops(
          typed: Writing(
            draft: .constant(""), attaching: Attaching(add: { taken.files += $0 })
          ).typed, taken: NSPasteboard.dropped)))
    let folder = try file("inside.txt").deletingLastPathComponent()
    let drag = Drag(over: window)
    drag.draggingPasteboard.clearContents()
    drag.draggingPasteboard.writeObjects([try file("list.csv") as NSURL, folder as NSURL])
    defer { drag.draggingPasteboard.clearContents() }

    let destination = { window.all(NSView.self).first { !$0.registeredDraggedTypes.isEmpty } }
    try await until("It takes drags") { destination() != nil }
    let column = try #require(destination())
    #expect(column.draggingEntered(drag) == .copy)
    #expect(column.draggingUpdated(drag) == .copy)
    #expect(column.prepareForDragOperation(drag))
    #expect(column.performDragOperation(drag))
    try await until("They're attached") { taken.files.count == 2 }
    #expect(taken.files.first?.name == "list.csv")
    #expect(try await taken.files[1].fetch().pathExtension == "zip")
  }

  @Test func opensThePicturePressedBesideTheOthers() async throws {
    let window = try showPictures()

    try await until("The pictures show") { window.button("dusk 1.png") != nil }
    try window.press("dusk 1.png")
    try await until("All three are there") {
      QLPreviewPanel.sharedPreviewPanelExists() && QLPreviewPanel.shared().isVisible
        && QLPreviewPanel.shared().dataSource?.numberOfPreviewItems(in: .shared()) == 3
    }
    #expect(shownPicture == "dusk 1.png")
    QLPreviewPanel.shared().close()
    try await until("It's closed") { !QLPreviewPanel.shared().isVisible }
  }

  @Test func opensAnotherPictureStillOnItsWay() async throws {
    let window = try showPictures(slowly: "2")

    try await until("The pictures show") { window.button("dusk 2.png") != nil }
    try window.press("dusk 0.png")
    try await until("The first is open") { shownPicture == "dusk 0.png" }
    try window.press("dusk 2.png")
    try await until("The other one is open") { shownPicture == "dusk 2.png" }
    try await Task.sleep(for: .milliseconds(300))
    #expect(QLPreviewPanel.shared().isVisible)
    QLPreviewPanel.shared().close()
    try await until("It's closed") { !QLPreviewPanel.shared().isVisible }
  }

  private var shownPicture: String? {
    guard QLPreviewPanel.sharedPreviewPanelExists(), QLPreviewPanel.shared().isVisible else {
      return nil
    }
    return QLPreviewPanel.shared().currentPreviewItem?.previewItemURL?.lastPathComponent
  }

  private func showPictures(slowly slow: String? = nil) throws -> NSWindow {
    let kept = KeptFiles.some()
    let sent = (0..<3).map {
      SentFile(hash: "\($0)", mediaType: "image/png", name: "dusk \($0).png")
    }
    for file in sent {
      let place = URL.temporaryDirectory.appending(path: UUID().uuidString)
      try dot.write(to: place)
      try kept.keep(place, at: kept.place(for: file, hash: try #require(file.hash)))
    }
    let real = FileSource.lumkin(.nowhere, kept: kept)
    let source = FileSource(
      fetch: { file in
        if file.hash == slow { try await Task.sleep(for: .milliseconds(500)) }
        return try await real.fetch(file)
      }, touched: real.touched, asset: real.asset, upload: real.upload,
      transcribe: real.transcribe)
    return try shown(Sent(files: sent, goal: nil).environment(FileShelf(source: source)))
  }
}
