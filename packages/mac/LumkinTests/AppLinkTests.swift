import Foundation
import Testing

@testable import Lumkin

@Suite struct AppLinkTests {
  private func link(_ text: String) throws -> AppLink? { AppLink(try #require(URL(string: text))) }

  @Test func opensALumkinFromItsPage() throws {
    let address = try #require(ServerAddress("https://lumkin.example.com"))

    #expect(
      try link("lumkin://connect?server=https://lumkin.example.com/anything")
        == .connect(address))
  }

  @Test func comesBackFromTheBrowser() throws {
    #expect(
      try link("lumkin://connected?code=abc&state=xyz") == .connected(code: "abc", state: "xyz"))
  }

  @Test(arguments: [
    "lumkin://connect", "lumkin://connect?server=http://lumkin.example.com",
    "lumkin://connect?server=file:///etc", "lumkin://connected?code=abc",
    "https://connect?server=https://lumkin.example.com", "lumkin://elsewhere?server=x",
  ]) func ignoresAnythingElse(_ text: String) throws { #expect(try link(text) == nil) }

  @Test(arguments: [
    ("lumkin.example.com", "https://lumkin.example.com"),
    (" https://Lumkin.example.com/threads ", "https://lumkin.example.com"),
    ("lumkin.example.com:8443", "https://lumkin.example.com:8443"),
    ("localhost:8080", "http://localhost:8080"),
  ]) func readsAnAddressAsPeopleWriteIt(_ written: String, _ address: String) {
    #expect(ServerAddress(written: written)?.origin == address)
  }

  @Test(arguments: ["", "  ", "http://lumkin.example.com", "my server", "ftp://example.com"])
  func refusesWhatIsNotAnAddress(_ written: String) {
    #expect(ServerAddress(written: written) == nil)
  }

  @Test func provesTheKeyAsTheStandardDoes() {
    #expect(
      ProofKey.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    #expect(ProofKey.random().count == 43)
    #expect(Set((1...10).map { _ in ProofKey.random() }).count == 10)
  }
}
