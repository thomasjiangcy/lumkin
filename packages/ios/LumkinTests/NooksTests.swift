import SwiftUI
import Testing
import WebKit

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct NooksTests {
  private func opening(
    as session: Session? = nil, kept: WKWebsiteDataStore = .nonPersistent(),
    _ use: (NookPage, Nook) async throws -> Void
  ) async throws {
    let session = if let session { session } else { try await RealLumkin.session() }

    try await following(as: session) { threads in
      try await until("The nooks are listed") { !threads.nooks.isEmpty }
      let nook = try #require(threads.nooks.first)
      let server = LumkinServer(address: session.address)
      let page = NookPage(
        nook.id, at: server.page(of: nook.id, inside: ""), as: session, kept: kept)
      let window = try shown(
        NavigationStack { NookScreen(name: nook.name, scene: nook.scene, page: page) })
      defer { window.isHidden = true }

      #expect(nook.name == "Things")
      try await until("The nook is shown") { page.isReady }
      let hasItems = try await page.read(
        """
        performance.getEntriesByType('resource').some(({ name, responseEnd }) =>
          name.endsWith('/calls') && responseEnd > 0)
        """)
      #expect(hasItems)
      try await use(page, nook)
    }
  }

  @Test func opensANookAndGoesBackInsideIt() async throws {
    try await opening { page, nook in
      #expect(try await page.read("document.querySelector('.nook-bar') === null"))
      #expect(!page.isInside)

      try await page.nookSays(["type": "go", "path": "/items/2"])
      try await until("It's inside") { page.isInside }
      #expect(try await page.read("location.pathname === '/nooks/\(nook.id)/items/2'"))

      page.back()
      try await until("It's back") { !page.isInside }
      #expect(try await page.read("location.pathname === '/nooks/\(nook.id)'"))
    }
  }

  @Test func keepsItsPlaceWhenItIsShownAgain() async throws {
    try await opening { page, nook in
      try await page.nookSays(["type": "go", "path": "/items/2"])
      try await until("It's inside") { page.isInside }

      let again = Task { await page.open() }
      defer { again.cancel() }
      try await Task.sleep(for: .milliseconds(500))

      #expect(try await page.read("location.pathname === '/nooks/\(nook.id)/items/2'"))
      page.back()
      try await until("It's back") { !page.isInside }
    }
  }

  @Test func downloadsItsPageOnlyOnceAndKeepsTheSignInOffTheDisk() async throws {
    let session = try await RealLumkin.session()
    let kept = WKWebsiteDataStore(forIdentifier: UUID())
    let downloaded = """
      performance.getEntriesByType('resource').some(({ name, transferSize }) =>
        name.endsWith('.js') && transferSize > 0)
      """

    try await opening(as: session, kept: kept) { page, _ in
      let isDownloaded = try await page.read(downloaded)
      #expect(isDownloaded)
    }
    try await opening(as: session, kept: kept) { page, _ in
      let isDownloaded = try await page.read(downloaded)
      #expect(!isDownloaded)
    }

    let library = FileManager.default.enumerator(
      at: .libraryDirectory, includingPropertiesForKeys: nil)
    let written = (library?.compactMap { $0 as? URL } ?? []).filter { file in
      (try? Data(contentsOf: file))?.range(of: Data(session.token.utf8)) != nil
    }
    #expect(written == [])
  }

  @Test func opensAPlaceHoweverItsAddressIsWritten() async throws {
    let session = try await RealLumkin.session()
    let server = LumkinServer(address: session.address)

    try await following(as: session) { threads in
      try await until("The nooks are listed") { !threads.nooks.isEmpty }
      let nook = try #require(threads.nooks.first)
      let page = NookPage(
        nook.id, at: server.page(of: nook.id, inside: "/items?by='a'"), as: session)
      let opening = Task { await page.open() }
      defer { opening.cancel() }

      try await until("It opens") { page.isReady }
    }
  }

  @Test(arguments: ["reading", "watering", "keys", "music", "photos", "stars", "resting"])
  func startsMovingFromItsPicture(scene: String) throws {
    let nook = Nook(id: "1", name: "Things", scene: scene)
    let still = try pixels(of: Image(nook.drawing).resizable())
    let moving = try pixels(of: NookMoment(play: Nook.play(of: scene), moment: 0, sway: 0))
    let later = try pixels(of: NookMoment(play: Nook.play(of: scene), moment: 0.3, sway: 1))

    #expect(still.contains { $0 != still[0] })
    #expect(differing(still, moving) < 0.005)
    #expect(differing(still, later) > 0.005)
  }

  private func pixels(of picture: some View) throws -> [UInt8] {
    let renderer = ImageRenderer(content: picture.frame(width: 192, height: 192))
    let image = try #require(renderer.cgImage)
    let bitmap = try #require(
      CGContext(
        data: nil, width: 192, height: 192, bitsPerComponent: 8, bytesPerRow: 192 * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    bitmap.draw(image, in: CGRect(x: 0, y: 0, width: 192, height: 192))
    let data = try #require(bitmap.data)

    return Array(UnsafeRawBufferPointer(start: data, count: 192 * 192 * 4))
  }

  private func differing(_ one: [UInt8], _ other: [UInt8]) -> Double {
    let count = zip(one, other).count { abs(Int($0) - Int($1)) > 48 }
    return Double(count) / Double(one.count)
  }

  @Test func leavesMainUnreadWhileANookCoversIt() async throws {
    try await following(as: RealLumkin.session()) { threads in
      threads.isMainCovered = true
      try await RealLumkin.say("What's on today?")
      try await until("The reply shows") { threads.main.said.last == "Nothing is planned." }
      try await Task.sleep(for: .milliseconds(500))
      #expect(!threads.main.isRead)

      threads.isMainCovered = false
      try await until("It's read") { threads.main.isRead }
    }
  }

  @Test func opensTheSameNookOnce() {
    let open = OpenNooks()

    open.open(.nook(id: "1", name: "Things"))
    open.open(.nook(id: "1", name: ""))
    #expect(open.places == [.nook(id: "1", name: "Things")])
    open.open(.nook(id: "1", name: "", inside: "/items/2"))
    #expect(open.places == [.nook(id: "1", name: "", inside: "/items/2")])
    open.open(.nook(id: "2", name: "Recipes"))
    #expect(open.places.count == 2)
  }

  @Test func staysInTheNookItOpened() async throws {
    try await opening { page, nook in
      _ = try await page.web.callJavaScript("location.href = '/nooks'")
      _ = try await page.web.callJavaScript("location.href = 'https://example.com/'")
      _ = try await page.web.callJavaScript("location.href = '/'")
      try await until("It asks to leave") { page.hasLeft }
      #expect(try await page.read("location.pathname === '/nooks/\(nook.id)'"))
    }
  }

  @Test func opensOnlyLinksToNooksOnThisLumkin() throws {
    let lumkin = try #require(ServerAddress("https://lumkin.example.com"))
    let id = "0f8de3a8-7584-44e6-bcd1-36445ae5e4a2"
    func place(_ link: String) throws -> NookPlace? {
      NookPlace(try #require(URL(string: link)), on: lumkin)
    }

    #expect(try place("https://lumkin.example.com/nooks") == .list)
    #expect(
      try place("https://lumkin.example.com/nooks/\(id)") == .nook(id: id, name: ""))
    #expect(
      try place("https://lumkin.example.com/nooks/\(id)/items/2?by=a%20b")
        == .nook(id: id, name: "", inside: "/items/2?by=a%20b"))
    #expect(try place("https://lumkin.example.com/nooks/\(id)/../../setup") == nil)
    #expect(try place("https://lumkin.example.com/nooks/\(id)/%2e%2e/%2E%2E/setup") == nil)
    #expect(try place("https://lumkin.example.com/nooks/things") == nil)
    #expect(try place("https://lumkin.example.com/asks/\(id)") == nil)
    #expect(try place("https://elsewhere.example.com/nooks/\(id)") == nil)
  }
}

extension NookPage {
  fileprivate func read(_ script: String) async throws -> Bool {
    try await web.callJavaScript("return \(script)") as? Bool == true
  }

  fileprivate func nookSays(_ message: [String: String]) async throws {
    _ = try await web.callJavaScript(
      """
      const { contentWindow } = document.querySelector("iframe");
      dispatchEvent(new MessageEvent("message", { data: message, source: contentWindow }));
      """, arguments: ["message": message])
  }
}
