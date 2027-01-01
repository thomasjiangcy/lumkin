import Testing

@testable import Lumkin

@Suite struct ServerAddressTests {
  @Test(arguments: [
    ("https://Lumkin.Example.com", "https://lumkin.example.com"),
    ("https://lumkin.example.com/", "https://lumkin.example.com"),
    ("https://lumkin.example.com:8443/asks/1?a=b#c", "https://lumkin.example.com:8443"),
    ("https://lumkin.example.com:443", "https://lumkin.example.com"),
    ("http://localhost:4000", "http://localhost:4000"),
    ("http://localhost:80", "http://localhost"),
  ])
  func keepsOnlyWhereLumkinIs(link: String, origin: String) {
    #expect(ServerAddress(link)?.origin == origin)
  }

  @Test(arguments: [
    "", "lumkin.example.com", "https://", "http://lumkin.example.com",
    "ftp://lumkin.example.com", "https://ana:secret@lumkin.example.com",
  ])
  func turnsDownWhereItCannotBe(link: String) {
    #expect(ServerAddress(link) == nil)
  }
}
