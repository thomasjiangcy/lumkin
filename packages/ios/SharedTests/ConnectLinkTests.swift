import Testing

@testable import Lumkin

@Suite struct ConnectLinkTests {
  private nonisolated static let code = "hV3qkP0sR8mYtW2xNcA7eLzB5uJdF9gQ1iKoT4vXnCw"

  @Test func saysWhereLumkinIsAndHowToConnect() {
    let link = ConnectLink("  https://lumkin.example.com:8443/#\(Self.code)\n")

    #expect(link?.address.origin == "https://lumkin.example.com:8443")
    #expect(link?.code == Self.code)
  }

  @Test(arguments: [
    "", code, "https://lumkin.example.com/", "https://lumkin.example.com/#", "Milk, eggs",
    "https://lumkin.example.com/#\(code)a", "https://lumkin.example.com/#\(code.dropLast())%",
    "http://lumkin.example.com/#\(code)", "https://ana:secret@lumkin.example.com/#\(code)",
  ])
  func turnsDownAnythingElse(text: String) {
    #expect(ConnectLink(text) == nil)
  }
}
