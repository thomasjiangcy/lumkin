import Testing
import UIKit
import UniformTypeIdentifiers

@testable import Lumkin

private func written(_ data: Data, _ name: String) throws -> PickedFile {
  let place = try placeAside(named: name)
  try data.write(to: place)
  return PickedFile(file: place)
}

private func list(_ words: String = "Two jumpers") throws -> PickedFile {
  try written(Data("\(words) \(UUID().uuidString)".utf8), "packing.txt")
}

private func halves(turned: Bool) throws -> URL {
  let shape = UIGraphicsImageRendererFormat()
  shape.scale = 1
  let image = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 30), format: shape).image {
    UIColor.black.setFill()
    $0.fill(CGRect(x: 0, y: 0, width: 20, height: 30))
    UIColor.white.setFill()
    $0.fill(CGRect(x: 20, y: 0, width: 20, height: 30))
  }
  return try saved([try #require(image.cgImage)], as: .heic, turned: turned)
}

private func saved(_ images: [CGImage], as type: UTType, turned: Bool = false) throws -> URL {
  let place = try placeAside(named: "photo.\(type.preferredFilenameExtension ?? "")")
  let file = try #require(
    CGImageDestinationCreateWithURL(
      place as CFURL, type.identifier as CFString, images.count, nil))

  for image in images {
    CGImageDestinationAddImage(
      file, image,
      [
        kCGImagePropertyOrientation: turned ? 6 : 1,
        kCGImagePropertyGPSDictionary: [
          kCGImagePropertyGPSLatitude: 36.3, kCGImagePropertyGPSLatitudeRef: "N",
        ],
        kCGImageDestinationLossyCompressionQuality: 1,
      ] as CFDictionary)
  }
  #expect(CGImageDestinationFinalize(file))
  return place
}

private func brightness(of place: URL, atHeight share: CGFloat) throws -> CGFloat {
  let picture = try #require(UIImage(contentsOfFile: place.path(percentEncoded: false)))
  let image = try #require(picture.cgImage)
  var pixel: [UInt8] = [0]
  let drawn = try #require(
    CGContext(
      data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 1,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue))
  let spot = try #require(
    image.cropping(
      to: CGRect(
        x: image.width / 2, y: Int(CGFloat(image.height) * share), width: 1, height: 1)))
  drawn.draw(spot, in: CGRect(x: 0, y: 0, width: 1, height: 1))
  drawn.flush()
  let data = try #require(drawn.makeImage()?.dataProvider?.data as Data?)
  return CGFloat(try #require(data.first)) / 255
}

private func hasLocation(_ place: URL) throws -> Bool {
  let source = try #require(CGImageSourceCreateWithURL(place as CFURL, nil))
  let about = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
  return about?[kCGImagePropertyGPSDictionary] != nil
}

private func picture(_ width: Int, _ height: Int, as type: UTType) throws -> URL {
  var noise = Data(count: width * height * 4)
  noise.withUnsafeMutableBytes { arc4random_buf($0.baseAddress, $0.count) }
  let pixels = try #require(CGDataProvider(data: noise as CFData))
  let image = try #require(
    CGImage(
      width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
      provider: pixels, decode: nil,
      shouldInterpolate: false, intent: .defaultIntent))
  return try saved([image], as: type)
}

extension LiveThread {
  fileprivate var sentFiles: [[SentFile]] {
    items.compactMap { item in
      if case .you(let message) = item.kind, !message.files.isEmpty { message.files } else { nil }
    }
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct SendingFilesTests {
  @Test func sendsAPhotoAndADocument() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      let main = lumkin.threads.main
      let photo = try picture(60, 40, as: .png)
      main.composer.attachments.add([PickedFile(file: photo), try list()])
      main.composer.draft = "What's on today?"
      #expect(main.composer.attachments.shown.map(\.name) == ["photo.png", "packing.txt"])
      #expect(!main.composer.attachments.canSend)
      main.composer.send()
      #expect(main.composer.draft == "What's on today?")

      try await until("They're uploaded") { main.composer.attachments.canSend }
      #expect(main.composer.attachments.shown.first?.photo != nil)
      #expect(main.composer.attachments.shown.last?.about == "TXT · 48 B")
      main.composer.send()
      #expect(main.composer.attachments.shown.isEmpty)
      #expect(main.composer.draft.isEmpty)
      let sent = try #require(main.sentFiles.last)
      #expect(sent.map(\.name) == ["photo.png", "packing.txt"])

      try await until("The reply shows") { main.said.last == "Nothing is planned." }
      let shown = try #require(main.sentFiles.last)
      #expect(shown == sent)
      #expect(shown.map(\.mediaType) == ["image/png", "text/plain"])
      #expect(shown.first?.dimensions == SentFile.Dimensions(width: 60, height: 40))
      #expect(main.sentFiles.filter { $0 == sent }.count == 1)
    }
  }

  @Test func sendsFilesWithNoWordsInOrder() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let main = lumkin.threads.main
      var hashes: [String?] = []

      for name in ["One", "Two"] {
        main.composer.attachments.add([try list(name)])
        try await until("It's uploaded") { main.composer.attachments.canSend }
        hashes.append(main.composer.attachments.files.first?.hash)
        main.composer.send()
      }
      #expect(main.sentFiles.suffix(2).map(\.first?.hash) == hashes)
      try await until("They're answered") { !main.isSending && !main.isWorking }
      #expect(main.sentFiles.suffix(2).map(\.first?.hash) == hashes)
      #expect(Set(main.items.map(\.id)).count == main.items.count)
    }
  }

  @Test func turnsPhotosIntoOnesLumkinCanSee() async throws {
    let photo = try halves(turned: true)
    #expect(try hasLocation(photo))
    let seen = try await PreparedFile.make(from: photo, isPhoto: true)
    #expect(seen.file.name == "photo.jpg")
    #expect(seen.file.mediaType == "image/jpeg")
    #expect(seen.file.dimensions == SentFile.Dimensions(width: 30, height: 40))
    #expect(try brightness(of: seen.place, atHeight: 0.2) < 0.2)
    #expect(try brightness(of: seen.place, atHeight: 0.8) > 0.8)
    #expect(!(try hasLocation(seen.place)))

    let large = try picture(2000, 1500, as: .png)
    let size = try #require(try large.resourceValues(forKeys: [.fileSizeKey]).fileSize)
    #expect(size > 5 * 1024 * 1024)
    let asFile = try await PreparedFile.make(from: large, isPhoto: false)
    #expect(asFile.file.size == size)
    let asPhoto = try await PreparedFile.make(from: large, isPhoto: true)
    #expect(try #require(asPhoto.file.size) <= 5 * 1024 * 1024)
  }

  @Test func sendsDocumentsJustAsTheyAre() async throws {
    let page = try picture(20, 20, as: .png)
    let source = try #require(CGImageSourceCreateWithURL(page as CFURL, nil))
    let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
    let scan = try saved([image, image], as: .tiff)
    let bytes = try Data(contentsOf: scan)

    let prepared = try await PreparedFile.make(from: scan, isPhoto: false)
    #expect(prepared.file.mediaType == "image/tiff")
    #expect(try Data(contentsOf: prepared.place) == bytes)
  }

  @Test func addsWhatIsDropped() async throws {
    let words = Data("Boots".utf8)
    let good = NSItemProvider()
    good.suggestedName = "list.pdf"
    good.registerDataRepresentation(for: .pdf, visibility: .all) { done in
      done(words, nil)
      return nil
    }
    let lost = NSItemProvider()
    lost.suggestedName = "lost.pdf"
    lost.registerDataRepresentation(for: .pdf, visibility: .all) { done in
      done(nil, CocoaError(.fileReadUnknown))
      return nil
    }

    let server = try await RealLumkin.connected()
    let attachments = Attachments(source: .lumkin(server, kept: .some()))
    attachments.add([good, lost].compactMap(PickedFile.init(dropped:)))
    #expect(attachments.shown.count == 2)
    try await until("Both are settled") { !attachments.shown.contains(where: \.isUploading) }
    #expect(attachments.files.map(\.size) == [words.count])
    #expect(attachments.shown.last?.state == .failed("Couldn't add this", canRetry: false))
  }

  @Test func saysWhyAFileDidNotUpload() {
    #expect(Attachments.why(LumkinServer.Failure.unexpected(status: 507)) == .Words.filesNoRoom)
    #expect(
      Attachments.why(LumkinServer.Failure.unexpected(status: 503)) == .Words.filesCannotSaveAgain)
    #expect(
      Attachments.why(LumkinServer.Failure.unexpected(status: 500)) == .Words.filesUploadAgain)
  }

  @Test func uploadsOnceItCanBeRead() async throws {
    let place = try list()
    var tries = 0
    let server = try await RealLumkin.connected()
    let attachments = Attachments(source: .lumkin(server, kept: .some()))
    attachments.add([
      PickedFile(name: "packing.txt", type: .plainText) {
        tries += 1
        if tries == 1 { throw CocoaError(.fileReadUnknown) }
        return try await place.fetch()
      }
    ])

    try await until("It fails") { !attachments.shown.contains(where: \.isUploading) }
    #expect(!attachments.canSend)
    attachments.retry(try #require(attachments.shown.first?.id))
    try await until("It's uploaded") { attachments.canSend }
    #expect(attachments.files.first?.hash != nil)
  }

  @Test func keepsAFailedFileWhenAThreadIsClosed() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      let message = try #require(lumkin.threads.main.latest)
      lumkin.threads.open(on: message)
      let side = try #require(lumkin.threads.side)
      side.composer.attachments.add([
        PickedFile(name: "packing.txt", type: .plainText) { throw CocoaError(.fileReadUnknown) }
      ])
      try await until("It fails") {
        !side.composer.attachments.shown.contains(where: \.isUploading)
      }
      lumkin.threads.close()
      lumkin.threads.open(on: message)
      #expect(lumkin.threads.side?.composer.attachments.shown.map(\.name) == ["packing.txt"])
    }
  }

  @Test func saysWhenTooManyFilesCameBack() throws {
    let files = (1...11).map { SentFile(hash: "\($0)", mediaType: "text/plain", name: "\($0)") }
    let drafts = try Drafts.some()
    let tried = SentMessage(key: "a", text: "", files: files, after: 0)
    drafts.save(Draft(files: files, tried: [tried]), for: "main")

    let main = LiveThreads(server: .nowhere, drafts: drafts).main
    #expect(main.problem == Attachments.tooMany)
    main.composer.attachments.remove(try #require(main.composer.attachments.shown.first?.id))
    #expect(main.problem == "That didn't send. Check your connection, and try again.")
  }

  @Test func saysWhenAFileDidNotUploadAndTriesAgain() async throws {
    let attachments = Attachments(source: .lumkin(.nowhere, kept: .some()))
    attachments.add([try list()])
    let failed = Attached.State.failed("No connection. Try again", canRetry: true)

    try await until("It fails") { attachments.shown.first?.state == failed }
    #expect(!attachments.canSend)
    let id = try #require(attachments.shown.first?.id)
    attachments.retry(id)
    #expect(attachments.shown.first?.state == .uploading(0))
    try await until("It fails again") { attachments.shown.first?.state == failed }
    attachments.remove(id)
    #expect(attachments.shown.isEmpty)
  }

  @Test func addsAtMostTen() throws {
    let attachments = Attachments(source: .lumkin(.nowhere, kept: .some()))
    attachments.add(try (1...11).map { _ in try list() })

    #expect(attachments.shown.count == 10)
    #expect(attachments.problem == "A message can have at most 10 files.")
    attachments.remove(try #require(attachments.shown.first?.id))
    #expect(attachments.problem == nil)
  }

  @Test func keepsFilesThatDidNotSendForTheNextTimeItOpens() async throws {
    let server = try await RealLumkin.connected()
    let uploading = Attachments(source: .lumkin(server, kept: .some()))
    uploading.add([
      try list(), PickedFile(file: try picture(9, 9, as: .png)),
    ])
    try await until("They're uploaded") { uploading.canSend }
    let files = uploading.files

    let drafts = try Drafts.some()
    drafts.save(Draft(files: files), for: "main")
    let lost = LiveThreads(server: .nowhere, drafts: drafts).main
    #expect(lost.composer.attachments.files == files)
    lost.composer.send()
    #expect(lost.sentFiles == [files])
    #expect(drafts.read("main").files == files)
    try await until("It gives up") { !lost.isSending }
    #expect(lost.sentFiles.isEmpty)
    #expect(lost.composer.attachments.files == files)
    #expect(lost.problem == "That didn't send. Check your connection, and try again.")
    let kept = drafts.read("main")
    #expect(kept.files == files)

    try await following(on: server, drafts: drafts) { lumkin in
      let main = lumkin.threads.main
      #expect(main.composer.attachments.files == files)
      try await until("Its picture shows") { main.composer.attachments.shown.last?.photo != nil }
      main.composer.send()
      try await until("They're sent") { !main.isSending }
      #expect(main.sentFiles.last == files)
      #expect(drafts.read("main") == Draft())
      let tried = try #require(kept.tried.first)
      _ = try await server.say(
        "", files: files, key: tried.key, in: "main")
      try await until("They're answered") { !main.isWorking }
      #expect(main.sentFiles.filter { $0 == files }.count == 1)
    }
  }

  @Test func takesBackOnlyFilesThatDidNotArrive() async throws {
    let server = try await RealLumkin.connected()
    let uploading = Attachments(source: .lumkin(server, kept: .some()))
    uploading.add([try list("One"), try list("Two")])
    try await until("They're uploaded") { uploading.canSend }
    let files = uploading.files
    let latest = try await server.read("main", after: nil).events.last?.seq ?? 0
    let tried = files.map {
      SentMessage(key: UUID().uuidString, text: "", files: [$0], after: latest)
    }
    let drafts = try Drafts.some()
    drafts.save(Draft(files: files, tried: tried), for: "main")
    _ = try await server.say(
      "", files: [files[0]], key: tried[0].key, in: "main")

    try await following(on: server, drafts: drafts) { lumkin in
      #expect(lumkin.threads.main.composer.attachments.files == [files[1]])
      #expect(drafts.read("main") == Draft(files: [files[1]], tried: [tried[1]]))
    }
  }
}
