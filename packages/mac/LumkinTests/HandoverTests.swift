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

    let id = try await HandoverFolder.leave(shared, in: folder)
    let arrived = try HandoverFolder.take(id, from: folder)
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
    let id = try await HandoverFolder.leave(Shared([item([])]), in: folder)
    let old = folder.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: old, withIntermediateDirectories: false)
    try FileManager.default.setAttributes(
      [.creationDate: Date.now.addingTimeInterval(-7200)], ofItemAtPath: old.path())

    _ = try HandoverFolder.take(id, from: folder)
    #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path()).isEmpty)
    #expect(throws: (any Error).self) { try HandoverFolder.take(id, from: folder) }
  }

  @Test func saysWhenThereAreTooMany() async throws {
    let files = try (0...PickedFile.most).map { index in
      try #require(NSItemProvider(contentsOf: try note(named: "\(index).txt")))
    }
    let id = try await HandoverFolder.leave(Shared([item(files)]), in: folder)
    let composer = try composer

    try HandoverFolder.take(id, from: folder).add(to: composer)
    #expect(composer.attachments.shown.count == PickedFile.most)
    #expect(composer.problem == Attachments.tooMany)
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
    let id = UUID()
    #expect(AppLink(try #require(AppLink.toShared(id))) == .shared(id))
    #expect(AppLink(try #require(URL(string: "lumkin://shared?id=../../etc"))) == nil)
  }

  @Test func carriesTheShareMenusExtension() throws {
    let plugIns = try #require(Bundle.main.builtInPlugInsURL)
    let sharer = try #require(Bundle(url: plugIns.appending(path: "Sharer.appex")))
    let about = sharer.object(forInfoDictionaryKey: "NSExtension") as? [String: Any]

    #expect(about?["NSExtensionPrincipalClass"] as? String == "Sharer.ShareController")
  }
}
