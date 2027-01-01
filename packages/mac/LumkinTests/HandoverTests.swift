import Foundation
import Testing
import UniformTypeIdentifiers

@testable import Lumkin

@Suite(.timeLimit(.minutes(1))) struct HandoverTests {
  private let folder = URL.temporaryDirectory.appending(path: "handover-\(UUID().uuidString)")

  private var composer: Composer {
    get throws {
      Composer(thread: "main", drafts: try .some(), source: .lumkin(.nowhere, kept: .some()))
    }
  }

  private func item(_ attachments: [NSItemProvider]) -> NSExtensionItem {
    let item = NSExtensionItem()
    item.attachments = attachments
    return item
  }

  private func note(named name: String = "plan.txt") throws -> URL {
    let place = try placeAside(named: name)
    try "Pack boots.".write(to: place, atomically: true, encoding: .utf8)
    return place
  }

  @Test func bringsFilesAndWordsToTheMessageBox() async throws {
    let link = try #require(URL(string: "https://example.com/trains"))
    let file = try #require(NSItemProvider(contentsOf: try note()))
    let shared = await Shared([
      item([file]), item([NSItemProvider(object: "For Friday" as NSString)]),
      item([NSItemProvider(object: link as NSURL)]),
    ])

    try await HandoverFolder.leave(shared, in: folder)
    let arrived = try #require(HandoverFolder.takeAll(from: folder).first)
    #expect(arrived.words == "For Friday\n\nhttps://example.com/trains")
    #expect(arrived.files.map(\.name) == ["plan.txt"])
    let brought = try #require(try await arrived.files.first?.fetch())
    #expect(try String(contentsOf: brought, encoding: .utf8) == "Pack boots.")

    let composer = try composer
    composer.draft = "Half written"
    arrived.add(to: composer)
    #expect(composer.draft == "Half written\n\nFor Friday\n\nhttps://example.com/trains")
    #expect(composer.attachments.shown.map(\.name) == ["plan.txt"])
  }

  @Test func leavesNothingBehind() async throws {
    try await HandoverFolder.leave(Shared([item([])]), in: folder)
    for (name, age) in [("new", 60.0), ("old", 7200.0)] {
      let unfinished = folder.appending(path: name)
      try FileManager.default.createDirectory(at: unfinished, withIntermediateDirectories: false)
      try FileManager.default.setAttributes(
        [.creationDate: Date.now.addingTimeInterval(-age)], ofItemAtPath: unfinished.path())
    }

    #expect(HandoverFolder.takeAll(from: folder).count == 1)
    #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path()) == ["new"])
    #expect(HandoverFolder.takeAll(from: folder).isEmpty)
  }

  @Test func saysWhenThereAreTooMany() async throws {
    let files = try (0...PickedFile.most).map { index in
      try #require(NSItemProvider(contentsOf: try note(named: "\(index).txt")))
    }
    try await HandoverFolder.leave(Shared([item(files)]), in: folder)
    let composer = try composer

    Arrivals(folder: folder).bring(to: composer)
    #expect(composer.attachments.shown.count == PickedFile.most)
    #expect(composer.problem == Attachments.tooMany)
  }

  @Test func bringsTheRestWhenOneFileIsLost() async throws {
    let good = try #require(NSItemProvider(contentsOf: try note()))
    let lost = NSItemProvider()
    lost.suggestedName = "gone.pdf"
    lost.registerDataRepresentation(for: .pdf, visibility: .all) { done in
      done(nil, CocoaError(.ubiquitousFileUnavailable))
      return nil
    }
    let words = NSItemProvider(object: "Both plans" as NSString)
    try await HandoverFolder.leave(Shared([item([good, lost]), item([words])]), in: folder)
    let composer = try composer

    Arrivals(folder: folder).bring(to: composer)
    #expect(composer.attachments.shown.map(\.name) == ["plan.txt"])
    #expect(composer.draft == "Both plans")
    #expect(composer.problem == "Some of that couldn't be added.")
  }

  @Test func keepsWhatYouShareUntilYouAreConnected() async throws {
    let file = try #require(NSItemProvider(contentsOf: try note()))
    try await HandoverFolder.leave(Shared([item([file])]), in: folder)
    let arrivals = Arrivals(folder: folder)
    let dropped = URL.temporaryDirectory.appending(path: "\(UUID().uuidString).txt")
    try "Bring socks.".write(to: dropped, atomically: true, encoding: .utf8)
    arrivals.drop([dropped])
    arrivals.bring(to: nil)
    Aside.empty()

    let composer = try composer
    arrivals.bring(to: composer)
    #expect(composer.attachments.shown.map(\.name) == [dropped.lastPathComponent, "plan.txt"])
    try await until("Both are read") {
      composer.attachments.shown.allSatisfy { !$0.about.isEmpty }
    }
  }

  @Test func takesFilesDroppedOnTheDockIcon() throws {
    let types = try #require(
      Bundle.main.object(forInfoDictionaryKey: "CFBundleDocumentTypes") as? [[String: Any]])
    #expect(types.first?["LSItemContentTypes"] as? [String] == [UTType.data.identifier])

    let composer = try composer
    Arrived(files: [PickedFile(file: try note())]).add(to: composer)
    #expect(composer.attachments.shown.map(\.name) == ["plan.txt"])
  }

  @Test func followsItsOwnLink() throws {
    #expect(AppLink(try #require(AppLink.toShared)) == .shared)
  }

  @Test func carriesTheShareMenusExtension() throws {
    let plugIns = try #require(Bundle.main.builtInPlugInsURL)
    let sharer = try #require(Bundle(url: plugIns.appending(path: "Sharer.appex")))
    let about = sharer.object(forInfoDictionaryKey: "NSExtension") as? [String: Any]

    #expect(about?["NSExtensionPrincipalClass"] as? String == "Sharer.ShareController")
  }
}
