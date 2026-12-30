import Foundation
import Testing

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) final class ConnectingTests {
  private let saved = SavedSession(service: "test-\(UUID().uuidString)")
  private let account: Account
  private var shown: [URL] = []

  private lazy var connecting = Connecting(account: account) { [weak self] in self?.shown.append($0)
  }

  init() throws {
    account = Account(saved: saved, drafts: try .some(), files: .some())
  }

  deinit {
    try? saved.forget()
  }

  private var address: ServerAddress {
    get throws { try #require(ServerAddress(try RealLumkin.setting("LUMKIN_URL"))) }
  }

  private func approved(_ page: URL) async throws -> AppLink {
    let approving = try #require(URL(string: try RealLumkin.setting("APPROVING_URL")))
    let (answer, _) = try await URLSession.shared.data(
      from: approving.appending(queryItems: [URLQueryItem(name: "page", value: page.absoluteString)]
      ))
    let back = try #require(URL(string: String(decoding: answer, as: UTF8.self)))

    return try #require(AppLink(back))
  }

  private func askedInTheBrowser() async throws -> URL {
    try await until("The browser opens") { shown.count == 1 }
    let page = try #require(shown.first)
    #expect(connecting.step == .approving(page))
    return page
  }

  @Test func connectsFromThePageOnceThePersonAgrees() async throws {
    connecting.open(.connect(try address))
    #expect(connecting.step == .asked(try address))
    #expect(shown.isEmpty)

    connecting.connect()
    connecting.open(try await approved(askedInTheBrowser()))
    try await until("It's connected") { account.session != nil }

    let session = try #require(account.session)
    #expect(session.address == (try address))
    #expect(try saved.read() == session)
    _ = try await LumkinServer(session).read("main", after: nil)
  }

  @Test func connectsToAWrittenAddress() async throws {
    connecting.written = try address.name
    connecting.connect()
    connecting.open(try await approved(askedInTheBrowser()))

    try await until("It's connected") { account.session != nil }
  }

  @Test func asksAboutTheAddressInTheLink() async throws {
    connecting.written = "lumkin.example.com"
    connecting.open(.connect(try address))

    #expect(connecting.step == .asked(try address))
    #expect(connecting.written.isEmpty)
  }

  @Test func aLinkLeavesAConnectionInProgressAlone() async throws {
    connecting.open(.connect(try address))
    connecting.connect()
    let page = try await askedInTheBrowser()
    connecting.open(.connect(try #require(ServerAddress("https://lumkin.example.com"))))

    #expect(connecting.step == .approving(page))
  }

  @Test func ignoresAnAnswerItDidNotAskFor() async throws {
    connecting.open(.connected(code: ProofKey.random(), state: ProofKey.random()))
    #expect(connecting.step == .writing)

    connecting.written = try address.name
    connecting.connect()
    let page = try await askedInTheBrowser()
    connecting.open(.connected(code: ProofKey.random(), state: ProofKey.random()))

    #expect(connecting.step == .approving(page))
    #expect(account.session == nil)
  }

  @Test func saysWhenTheCodeIsRefused() async throws {
    connecting.written = try address.name
    connecting.connect()
    let page = try await askedInTheBrowser()
    let asked = URLComponents(url: page, resolvingAgainstBaseURL: false)?.queryItems
    let state = try #require(asked?.first { $0.name == "state" }?.value)
    connecting.open(.connected(code: ProofKey.random(), state: state))

    try await until("It's refused") { connecting.problem == .refused }
    #expect(connecting.step == .writing)
    #expect(connecting.written == (try address.name))
  }

  @Test func staysOutOfTheBrowserUntilLumkinAnswers() async throws {
    connecting.written = "localhost:9"
    connecting.connect()
    try await until("It can't be reached") { connecting.problem == .unreachable }

    connecting.written = "my server"
    connecting.connect()
    #expect(connecting.problem == .notAnAddress)
    #expect(shown.isEmpty)
  }

  @Test func tellsAnOlderLumkinApart() async throws {
    connecting.written = try RealLumkin.setting("OLDER_URL")
    connecting.connect()

    try await until("It's older") { connecting.problem == .older }
    #expect(shown.isEmpty)
  }

  @Test func forgetsTheRequestWhenCancelled() async throws {
    connecting.written = try address.name
    connecting.connect()
    let answer = try await approved(askedInTheBrowser())
    connecting.cancel()
    connecting.open(answer)

    #expect(connecting.step == .writing)
    #expect(account.session == nil)
  }
}
