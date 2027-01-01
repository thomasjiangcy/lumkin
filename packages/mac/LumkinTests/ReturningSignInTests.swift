import Foundation
import SwiftUI
import Testing

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct ReturningSignInTests {
  private func link(_ port: UInt16) throws -> URL {
    var link = try #require(URLComponents(string: "https://sign-in.example.com/authorize"))
    link.queryItems = [
      URLQueryItem(name: "redirect_uri", value: "http://127.0.0.1:\(port)/auth/callback"),
      URLQueryItem(name: "state", value: "mine"),
    ]
    return try #require(link.url)
  }

  @Test func knowsWhichSignInsComeBackHere() throws {
    #expect(ReturnAddress(in: try link(1455))?.port == 1455)
    #expect(ReturnAddress(in: try link(1455))?.path == "/auth/callback")
    for other in [
      "https://t.me/BotFather",
      "https://sign-in.example.com/?redirect_uri=https://lumkin.example.com/finish",
      "https://sign-in.example.com/?redirect_uri=http://192.168.1.2:1455/auth/callback",
    ] {
      #expect(ReturnAddress(in: try #require(URL(string: other))) == nil)
    }
  }

  private func asking(_ address: String) -> Task<(Int, String), any Error> {
    Task {
      let address = try #require(URL(string: address))
      let (body, response) = try await URLSession.shared.data(from: address)
      let status = try #require(response as? HTTPURLResponse).statusCode
      return (status, String(decoding: body, as: UTF8.self))
    }
  }

  @Test func takesTheWholeAddressThatComesBack() async throws {
    let place = try #require(ReturnAddress(in: try link(41_455)))
    let here = "http://127.0.0.1:41455"
    var answers: [Task<(Int, String), any Error>] = []

    let returned = try await ReturningSignIn.wait(at: place, saying: "Go back to Lumkin.") {
      for path in [
        "/favicon.ico", "/auth/callback?code=a&state=old", "/auth/callback?code=a%20b&state=mine",
      ] {
        answers.append(asking(here + path))
      }
    }

    #expect(returned.absoluteString == "\(here)/auth/callback?code=a%20b&state=mine")
    #expect(try await answers[0].value == (404, ""))
    #expect(try await answers[1].value == (404, ""))
    #expect(try await answers[2].value == (200, "Go back to Lumkin."))
    let again = try await ReturningSignIn.wait(at: place, saying: "Again.") {
      answers.append(asking(returned.absoluteString))
    }
    #expect(again == returned)
    #expect(try await answers[3].value == (200, "Again."))
  }

  @Test func stopsListeningOnceTheCardCloses() async throws {
    let place = try #require(ReturnAddress(in: try link(41_456)))

    for _ in 0..<2 {
      var isOpen = false
      let waiting = Task {
        try await ReturningSignIn.wait(at: place, saying: "") { isOpen = true }
      }
      try await until("It listens") { isOpen }
      waiting.cancel()
      await #expect(throws: CancellationError.self) { try await waiting.value }
    }
  }

  @Test func opensThePageEvenIfItCannotListen() async throws {
    let place = try #require(ReturnAddress(in: try link(41_457)))
    var isOpen = false
    let first = Task { try await ReturningSignIn.wait(at: place, saying: "") { isOpen = true } }
    defer { first.cancel() }
    try await until("It listens") { isOpen }

    let page = CardPage(
      OpenCard(id: "model", mark: .openai, title: "Connect a model"),
      at: URL.temporaryDirectory, on: .nowhere)
    var opened: URL?
    let openURL = OpenURLAction {
      opened = $0
      return .handled
    }
    try await page.openElsewhere(try link(41_457), with: openURL)
    #expect(opened == (try link(41_457)))
    #expect(!page.isDone)
  }

  @Test func saysWhenLumkinDoesNotTakeIt() async throws {
    let server = try await RealLumkin.connected()
    let callback = try #require(URL(string: "http://127.0.0.1:1455/auth/callback?state=forged"))

    await #expect(throws: LumkinServer.Failure.self) {
      try await server.finishChatGPTSignIn(with: callback)
    }
  }
}
