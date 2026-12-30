import SwiftUI
import Testing

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct UpdatesTests {
  private final class Installs {
    var times = 0
    var isQuiet = false
  }

  private func installing(
    _ updates: Updates, _ installs: Installs, overdueAfter: Duration = .seconds(60)
  ) -> Task<Void, Never> {
    Task {
      await updates.installOnce(
        quietFor: .milliseconds(200), overdueAfter: overdueAfter,
        checkingEvery: .milliseconds(20)
      ) { installs.isQuiet }
    }
  }

  @Test func installsOnceNothingIsGoingOn() async throws {
    let (updates, installs) = (Updates(), Installs())
    let waiting = installing(updates, installs)
    defer { waiting.cancel() }

    updates.found { installs.times += 1 }
    try await Task.sleep(for: .milliseconds(400))
    #expect(installs.times == 0)

    installs.isQuiet = true
    try await Task.sleep(for: .milliseconds(60))
    installs.isQuiet = false
    try await Task.sleep(for: .milliseconds(400))
    #expect(installs.times == 0)

    installs.isQuiet = true
    try await until("It installs") { installs.times == 1 }
    #expect(!updates.isOverdue)
  }

  @Test func offersAButtonWhenItNeverGetsTheChance() async throws {
    let (updates, installs) = (Updates(), Installs())
    let waiting = installing(updates, installs, overdueAfter: .milliseconds(100))
    defer { waiting.cancel() }

    updates.found { installs.times += 1 }
    try await until("It offers") { updates.isOverdue }
    #expect(installs.times == 0)

    updates.update()
    #expect(installs.times == 1)
  }

  @Test func installsAtOnceWhenYouAskForIt() {
    let (updates, installs) = (Updates(), Installs())
    updates.look = {}

    updates.update()
    #expect(updates.isLooking)
    updates.found { installs.times += 1 }
    #expect(installs.times == 1)
  }

  @Test func triesAgainWhenItCouldNotRestart() async throws {
    let (updates, installs) = (Updates(), Installs())
    installs.isQuiet = true
    let waiting = installing(updates, installs)
    defer { waiting.cancel() }

    updates.beforeInstalling = { installs.times += 1 }
    updates.found {}
    try await until("It tries twice") { installs.times == 2 }

    updates.hasLooked()
    let tried = installs.times
    try await Task.sleep(for: .milliseconds(400))
    #expect(installs.times == tried)
    #expect(!updates.isReady)
  }

  @Test func offersTheDownloadWhenItCouldNotRestart() async throws {
    let updates = Updates(patience: .milliseconds(50))
    updates.look = {}
    updates.found {}

    updates.update()
    #expect(updates.isLooking)
    try await until("It gives up") { updates.hasFailed && !updates.isLooking }
  }

  @Test func saysWhenThereWasNothingToInstall() {
    let updates = Updates()
    updates.look = {}

    updates.hasLooked()
    #expect(!updates.hasFailed)

    updates.update()
    updates.hasLooked()
    #expect(updates.hasFailed)
    #expect(!updates.isLooking)
  }

  @Test func comesBackWhereYouWereOnlyAfterAnUpdate() throws {
    let name = "test-\(UUID().uuidString)"
    let store = try #require(UserDefaults(suiteName: name))
    defer { store.removePersistentDomain(forName: name) }
    let place = Reopening(version: "0.32.0", hasWindow: true, behind: 7, thread: "event")

    place.keep(in: store)
    #expect(Reopening.take(as: "0.33.0", from: store) == place)
    #expect(Reopening.take(as: "0.33.0", from: store) == nil)

    place.keep(in: store)
    #expect(Reopening.take(as: "0.32.0", from: store) == nil)
    #expect(Reopening.take(as: "0.33.0", from: store) == nil)
  }
}
