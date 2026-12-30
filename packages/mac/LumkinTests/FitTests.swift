import AppKit
import SwiftUI
import Testing

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct FitTests {
  private let ready = ReleaseNotice(version: "0.33.0", running: "0.31.0", news: [], step: .ready)

  private func lumkin(
    _ version: String, oldestApp: String = "0.32.0", canUpdate: Bool = true
  ) -> LumkinVersion {
    LumkinVersion(
      version: version, oldestApp: oldestApp, canUpdate: canUpdate,
      release: canUpdate ? ready : nil)
  }

  @Test func ordersVersions() throws {
    let versions = try ["0.9.12", "0.32.0", "0.32.1", "1.0.0"].map { try #require(Version($0)) }

    #expect(versions.shuffled().sorted() == versions)
    for other in ["", "dev", "0.0.0", "0.32", "0.32.0-beta.1"] { #expect(Version(other) == nil) }
  }

  @Test func saysWhichOneIsTooOld() {
    let fit = Fit(app: Version("0.32.0"), oldestLumkin: Version("0.32.0"))

    #expect(fit.problem(with: lumkin("0.32.0")) == nil)
    #expect(fit.problem(with: lumkin("0.40.0")) == nil)
    #expect(fit.problem(with: lumkin("0.40.0", oldestApp: "0.33.0")) == .appIsOld)
    #expect(
      fit.problem(with: lumkin("0.31.0")) == .lumkinIsOld(canUpdate: true, release: ready))
    #expect(
      fit.problem(with: lumkin("0.31.0", canUpdate: false))
        == .lumkinIsOld(canUpdate: false, release: nil))
  }

  @Test func fitsWhileEitherIsBeingWorkedOn() {
    let unreleased = Fit(app: Version("0.0.0"), oldestLumkin: Version("0.32.0"))
    let released = Fit(app: Version("0.32.0"), oldestLumkin: Version("0.32.0"))

    #expect(unreleased.problem(with: lumkin("0.40.0", oldestApp: "0.33.0")) == nil)
    #expect(released.problem(with: lumkin("dev")) == nil)
  }

  @Test func asksARealLumkin() async throws {
    let server = try await RealLumkin.connected()
    let current = Fit(app: Version("99.0.0"))
    let old = Fit(app: Version("0.1.0"))

    await current.check(server)
    await old.check(server)
    #expect(current.problem == nil)
    #expect(old.problem == .appIsOld)
    #expect(try await server.version().canUpdate)
  }

  @Test func checksEachTimeLumkinIsReached() async throws {
    let server = try await RealLumkin.connected()
    let lumkin = LiveLumkin(
      server: server, drafts: try .some(), source: .lumkin(server, kept: .some()))
    let fit = Fit(app: Version("0.1.0"))
    let checking = Task { await fit.follow(lumkin, on: server) }
    let following = Task { do { try await lumkin.follow() } catch {} }
    defer {
      checking.cancel()
      following.cancel()
    }

    try await until("It says so") { fit.problem == .appIsOld }
    #expect(lumkin.timesReached == 1)
  }

  @Test func triesAgainWhenTheUpdateDoesNotStart() async throws {
    var asked: [String] = []
    let window = try shown(
      UpdatePage(
        problem: .lumkinIsOld(canUpdate: true, release: ready), updates: Updates(),
        updateLumkin: {
          asked.append($0.version)
          if asked.count == 1 { throw URLError(.notConnectedToInternet) }
        }))

    try window.press("Update")
    try await until("It says that didn't go through") {
      window.says("That didn't go through. Check your connection, and try again.")
    }
    try await until("It can be pressed again") { window.canPress("Update") }
    try window.press("Update")
    try await until("It asks again") { asked == ["0.33.0", "0.33.0"] }
    #expect(window.says("This app is newer than your Lumkin."))
  }
}
