import Testing
import UIKit
import UniformTypeIdentifiers

@testable import Lumkin

private let onsen = URL(string: "https://example.com/onsen")!

private let lake = UIGraphicsImageRenderer(size: CGSize(width: 60, height: 40)).image {
  UIColor.blue.setFill()
  $0.fill($0.format.bounds)
}

private func item(_ attachments: [NSItemProvider], about: String? = nil) -> NSExtensionItem {
  let item = NSExtensionItem()
  item.attachments = attachments
  item.attributedContentText = about.map(NSAttributedString.init)
  return item
}

private func document(_ name: String) -> NSItemProvider {
  let item = NSItemProvider()
  item.suggestedName = name
  item.registerDataRepresentation(for: .pdf, visibility: .all) { done in
    done(Data("\(name) \(UUID().uuidString)".utf8), nil)
    return nil
  }
  return item
}

private func said(on server: LumkinServer) async throws -> [[ContentPart]] {
  let read = try await server.read("main", after: nil)
  let taken = read.events.compactMap {
    if case .input(let input) = $0.what { input.content } else { nil }
  }
  return taken + read.waiting.map(\.content)
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct SharingTests {
  @Test func readsAPageWithItsTitle() async {
    let page = await Shared([item([NSItemProvider(object: onsen as NSURL)], about: "Onsen towns")])

    #expect(page.link?.title == "Onsen towns")
    #expect(page.link?.place == "example.com")
    #expect(page.words.isEmpty)
    #expect(page.files.isEmpty)
  }

  @Test func readsWordsBesideALink() async {
    let shared = await Shared([
      item([NSItemProvider(object: "Look at this" as NSString)]),
      item([NSItemProvider(object: onsen as NSURL)]),
    ])

    #expect(shared.words == "Look at this")
    #expect(shared.link?.url == onsen)
    #expect(shared.link?.title == nil)
  }

  @Test func readsWordsAlone() async {
    let given = await Shared([item([NSItemProvider(object: "Two jumpers" as NSString)])])
    #expect(given.words == "Two jumpers")
    #expect(given.link == nil)

    let about = await Shared([item([], about: "Two jumpers")])
    #expect(about.words == "Two jumpers")
  }

  @Test func sendsAPhotoWithWordsWithoutWaitingForTheUpload() async throws {
    let server = try await RealLumkin.connected()
    let photo = NSItemProvider(item: lake, typeIdentifier: UTType.image.identifier)
    let sharing = Sharing(await Shared([item([photo])]), on: server)
    #expect(sharing.attachments.shown.map(\.isUploading) == [true])
    sharing.words = "What's on today?"
    sharing.send()
    #expect(sharing.isSending)

    try await until("It's sent") { sharing.isSent }
    #expect(sharing.problem == nil)
    let said = try #require(try await said(on: server).last)
    #expect(said.text == "What's on today?")
    #expect(said.files.map(\.name) == ["Photo.jpg"])
    #expect(said.files.map(\.mediaType) == ["image/jpeg"])
    sharing.close()
  }

  @Test func sendsALinkAfterTheWords() async throws {
    let server = try await RealLumkin.connected()
    let page = item([NSItemProvider(object: onsen as NSURL)], about: "Onsen towns")
    let sharing = Sharing(await Shared([page]), on: server)
    sharing.words = "And tomorrow?"
    sharing.send()

    try await until("It's sent") { sharing.isSent }
    let said = try #require(try await said(on: server).last)
    #expect(said.text == "And tomorrow?\n\nOnsen towns\nhttps://example.com/onsen")
  }

  @Test func takesTheFirstTenFiles() async {
    let shared = await Shared([item((1...12).map { document("\($0).pdf") })])
    let sharing = Sharing(shared, on: .nowhere)

    #expect(sharing.attachments.shown.map(\.name) == (1...10).map { "\($0).pdf" })
    #expect(sharing.attachments.problem == Attachments.tooMany)
    sharing.close()
    #expect(sharing.attachments.shown.isEmpty)
  }

  @Test func keepsWhatDidNotSend() async {
    let words = await Shared([item([NSItemProvider(object: "Two jumpers" as NSString)])])
    let sharing = Sharing(words, on: .nowhere)
    sharing.send()

    try? await until("It gives up") { sharing.problem == .notSent }
    #expect(sharing.problem == .notSent)
    #expect(!sharing.isSending)
    #expect(!sharing.isSent)
    #expect(sharing.words == "Two jumpers")
  }

  @Test func saysWhenItIsNotConnected() async throws {
    let server = try await RealLumkin.connected()
    let ended = LumkinServer.signedOut(at: server.address)
    let sharing = Sharing(Shared(words: "Two jumpers"), on: ended)
    await sharing.check()
    #expect(sharing.problem == .notConnected)

    let connected = Sharing(Shared(words: "Two jumpers"), on: server)
    await connected.check()
    #expect(connected.problem == nil)
  }

  @Test func sendsTextFilesAsFiles() async throws {
    let place = try placeAside(named: "packing.txt")
    try Data("Two jumpers".utf8).write(to: place)
    let shared = await Shared([item([try #require(NSItemProvider(contentsOf: place))])])

    #expect(shared.link == nil)
    let file = try #require(shared.files.first)
    #expect(try Data(contentsOf: await file.fetch()) == Data("Two jumpers".utf8))
  }

  @Test func takesAPictureWithoutAFileHoweverItComes() async throws {
    let data = try #require(lake.pngData())
    let place = try placeAside(named: "lake.png")
    try data.write(to: place)
    let bytes = NSItemProvider()
    bytes.registerDataRepresentation(for: .image, visibility: .all) { done in
      done(data, nil)
      return nil
    }
    let given = [
      NSItemProvider(item: lake, typeIdentifier: UTType.image.identifier), bytes,
      NSItemProvider(item: place as NSURL, typeIdentifier: UTType.image.identifier),
    ]

    for (item, type) in zip(given, ["image/jpeg", "image/png", "image/png"]) {
      let picked = try #require(PickedFile(dropped: item))
      let prepared = try await PreparedFile.make(from: picked.fetch(), isPhoto: picked.isPhoto)
      #expect(prepared.file.mediaType == type)
      #expect(prepared.file.dimensions?.width == lake.cgImage?.width)
    }
  }

  @Test func keepsAPictureWithoutAFileTheRightWayUp() async throws {
    let drawn = try #require(lake.cgImage)
    let turned = UIImage(cgImage: drawn, scale: 1, orientation: .right)
    let item = NSItemProvider(item: turned, typeIdentifier: UTType.image.identifier)
    let picked = try #require(PickedFile(dropped: item))
    let picture = try #require(UIImage(contentsOfFile: await picked.fetch().path))

    #expect(picture.size == CGSize(width: drawn.height, height: drawn.width))
  }

  @Test func sendsTheSameMessageOnlyOnce() async throws {
    let server = try await RealLumkin.connected()
    let (first, second) = ("Today \(UUID())", "Tomorrow \(UUID())")
    let sharing = Sharing(Shared(words: first), on: server)

    for words in [first, first, second] {
      sharing.words = words
      sharing.send()
      try await until("It's done") { !sharing.isSending }
      #expect(sharing.problem == nil)
    }
    let texts = try await said(on: server).map(\.text)
    #expect(texts.filter { $0 == first }.count == 1)
    #expect(texts.filter { $0 == second }.count == 1)
  }

  @Test func sendsNothingOnceItIsClosed() async throws {
    let server = try await RealLumkin.connected()
    var shared = await Shared([item([document("map.pdf")])])
    shared.words = "Never \(UUID())"
    let sharing = Sharing(shared, on: server)
    sharing.send()
    sharing.close()

    try await until("It has stopped") { !sharing.isSending }
    #expect(!sharing.isSent)
    #expect(!(try await said(on: server).map(\.text).contains(shared.words)))
  }

  @Test func staysOpenWhenAFileDoesNotUpload() async throws {
    let sharing = Sharing(await Shared([item([document("map.pdf")])]), on: .nowhere)
    sharing.send()

    try await until("It gives up") { !sharing.isSending }
    #expect(!sharing.isSent)
    #expect(sharing.attachments.shown.first?.hasFailed == true)
  }

  @Test func saysItIsNotConnectedWhenSendingIsRefused() async throws {
    let address = try await RealLumkin.connected().address
    let ended = LumkinServer.signedOut(at: address)
    let sharing = Sharing(Shared(words: "Two jumpers"), on: ended)
    sharing.send()

    try await until("It's refused") { !sharing.isSending }
    #expect(sharing.problem == .notConnected)
  }
}
