import Foundation
import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Released {
  var notice: ReleaseNotice?
  var updatedTo: String?
  var answers: [ReleaseNotice.Answer] = []

  init(_ notice: ReleaseNotice?) { self.notice = notice }
}

private struct Offering: View {
  let released: Released

  @State private var shown = ShownCards()

  var body: some View {
    Dock(
      writing: Writing(
        draft: .constant(""), shown: shown, release: released.notice, updatedTo: released.updatedTo,
        answerRelease: { _, given in
          released.answers.append(given)
          if released.answers.count == 1 { throw URLError(.notConnectedToInternet) }
        }), label: "Write to Lumkin", isOffline: false, ground: .bg)
  }
}

private func notice(_ step: ReleaseNotice.Step) -> ReleaseNotice {
  ReleaseNotice(
    version: "0.29.0", running: "0.28.0", news: ["Hold the microphone to talk"], step: step)
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct ReleaseTests {
  @Test func offersANewReleaseAndSaysOnceItIsIn() async throws {
    let released = Released(notice(.ready))
    let window = try shown(Offering(released: released))

    try await until("The row is there") { window.button("Update Lumkin?") != nil }
    try window.press("Update Lumkin?")
    try await until("It says what's new") { window.says("Hold the microphone to talk") }
    #expect(window.says("New in 0.29:"))
    try window.press("Update")
    try await until("It says that didn't go through") {
      window.says("That didn't go through. Check your connection, and try again.")
    }
    try window.press("Update")
    try await until("It closes") { !window.isShowingCard }
    #expect(released.answers == [.update, .update])

    released.notice = notice(.updating)
    try await until("It's updating") { window.says("Updating Lumkin") }
    #expect(window.button("Updating Lumkin") == nil)

    released.notice = nil
    released.updatedTo = "0.29.0"
    try await until("It's in") { window.says("Updated to 0.29") }
  }

  @Test func closesOnceItIsAnsweredElsewhere() async throws {
    let released = Released(notice(.failed))
    let window = try shown(Offering(released: released))

    try await until("The row is there") { window.button("Couldn't update Lumkin") != nil }
    try window.press("Couldn't update Lumkin")
    try await until("It says what's still there") {
      window.says("You're still on 0.28, with everything as it was.")
    }
    released.notice = notice(.updating)
    try await until("It closes") { !window.isShowingCard }
    #expect(released.answers.isEmpty)
  }

  @Test func asksTheServer() async throws {
    let server = try await RealLumkin.connected()

    #expect(try await server.release() == nil)
    try await server.answer(notice(.ready), .update)
  }
}
