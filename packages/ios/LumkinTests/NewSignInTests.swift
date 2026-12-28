import Foundation
import SwiftUI
import Testing

@testable import Lumkin

private struct SignedIn: Decodable {
  let id: String
  let here: Bool
}

@Observable private final class Arrived {
  var signIns: [NewSignIn]
  var answers: [NewSignIn.Answer] = []

  var goal: Goal?

  init(_ signIns: [NewSignIn]) { self.signIns = signIns }
}

private struct Asking: View {
  let arrived: Arrived

  var body: some View {
    Dock(
      writing: Writing(
        draft: .constant(""), newSignIns: arrived.signIns, goal: arrived.goal,
        answer: { _, given in
          arrived.answers.append(given)
          if arrived.answers.count == 1 { throw URLError(.notConnectedToInternet) }
        }), label: "Write to Lumkin", isOffline: false, ground: .bg)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct NewSignInTests {
  private func id(of session: Session) async throws -> String {
    var request = URLRequest(url: session.address.url.appending(path: "sign-ins"))
    request.setValue("__Host-lumkin_session=\(session.token)", forHTTPHeaderField: "Cookie")
    let (body, _) = try await URLSession.shared.data(for: request)

    return try #require(try JSONDecoder().decode([SignedIn].self, from: body).first(where: \.here))
      .id
  }

  private func trusted() async throws -> Session {
    let session = try await RealLumkin.session()
    let id = try await id(of: session)
    try await RealLumkin.page("POST", "sign-ins/\(id)/confirm")
    return session
  }

  private func arriving(
    _ use: (Session, LumkinServer, NewSignIn, Session) async throws -> Void
  ) async throws {
    let session = try await trusted()
    let lumkin = LumkinServer(address: session.address)

    try await following(as: session) { threads in
      let other = try await RealLumkin.session()
      let id = try await id(of: other)
      @MainActor func asked() -> NewSignIn? { threads.newSignIns.first { $0.id == id } }

      try await until("Lumkin asks about it") { asked() != nil }
      let signIn = try #require(asked())
      #expect(signIn.card.title == "New sign-in: Lumkin app on iPhone")
      #expect(abs(signIn.signedInAt.timeIntervalSinceNow) < 60)
      try await use(session, lumkin, signIn, other)
      try await until("The question goes") { asked() == nil }
      try await lumkin.answer(signIn, .mine, as: session)
    }
  }

  @Test func signsOutADeviceThatIsNotYours() async throws {
    try await arriving { session, lumkin, signIn, other in
      try await lumkin.answer(signIn, .notMine, as: session)
      do {
        _ = try await lumkin.newSignIns(as: other)
        Issue.record("The other device is still signed in")
      } catch LumkinServer.Failure.signedOut {}
    }
  }

  @Test func keepsADeviceThatIsYours() async throws {
    try await arriving { session, lumkin, signIn, other in
      try await lumkin.answer(signIn, .mine, as: session)
      _ = try await lumkin.newSignIns(as: other)
    }
  }

  private let phone = arrival("phone", app: "lumkin", system: "iphone")
  private let tablet = arrival("tablet", app: "safari", system: "ipad")

  private func asking(_ arrived: Arrived) async throws -> UIWindow {
    let window = try shown(Asking(arrived: arrived))

    try await until("The row is there") { window.button(tablet.card.title) != nil }
    try window.press(tablet.card.title)
    try await until("It asks") { window.button("Yes, it was me") != nil }
    return window
  }

  @Test func asksFromItsRowAndClosesOnceAnswered() async throws {
    let arrived = Arrived([tablet])
    let window = try await asking(arrived)

    #expect(window.says(tablet.question()))
    try window.press("Yes, it was me")
    try await until("It says that didn't go through") {
      window.says("That didn't go through. Check your connection, and try again.")
    }
    #expect(window.isShowingSheet)
    try window.press("No, sign it out")
    try await until("It closes") { !window.isShowingSheet }
    #expect(arrived.answers == [.mine, .notMine])
  }

  @Test func opensFromItsNotificationOnceItHasArrived() async throws {
    let arrived = Arrived([])
    let window = try shown(Asking(arrived: arrived))

    arrived.goal = Goal(id: tablet.id)
    try await Task.sleep(for: .milliseconds(300))
    #expect(!window.isShowingSheet)
    arrived.signIns = [phone, tablet]
    try await until("It asks") { window.says(tablet.question()) }
  }

  @Test func closesOnceItIsAnsweredElsewhere() async throws {
    let arrived = Arrived([tablet, phone])
    let window = try await asking(arrived)

    arrived.signIns = [tablet]
    try await Task.sleep(for: .milliseconds(300))
    #expect(window.isShowingSheet)
    arrived.signIns = []
    try await until("It closes") { !window.isShowingSheet }
    #expect(arrived.answers.isEmpty)
  }

  @Test func saysWhenItWas() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "Asia/Singapore"))
    calendar.locale = Locale(identifier: "en_GB")
    let clock = Clock(now: tablet.signedInAt + 86_400, calendar: calendar)

    #expect(tablet.question(on: clock) == "Yesterday at 15:25. Was it you?")
  }
}

private func arrival(_ id: String, app: String, system: String) -> NewSignIn {
  NewSignIn(
    id: id, device: Device(app: app, system: system),
    signedInAt: Date(timeIntervalSince1970: 1_798_010_700))
}
