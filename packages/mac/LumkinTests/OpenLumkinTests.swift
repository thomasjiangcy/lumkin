import Foundation
import Testing

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct OpenLumkinTests {
  private func opened(on server: LumkinServer) throws -> (Account, OpenLumkin) {
    let saved = SavedSession(service: "test-\(UUID().uuidString)")
    try saved.save(server.session)
    let account = Account(saved: saved, drafts: try .some(), files: .some())
    return (account, OpenLumkin(to: server.session, for: account))
  }

  @Test func followsBehindAClosedWindowWithoutMarkingAnythingRead() async throws {
    let server = try await RealLumkin.connected()
    let (account, open) = try opened(on: server)
    defer { try? account.forget() }
    let main = open.lumkin.threads.main

    open.lumkin.threads.isSeen = false
    open.follow()
    try await until("It's connected") { open.lumkin.connection == .connected }
    try await RealLumkin.say("What's on today?")
    try await until("The reply arrives") { main.said.last == "Nothing is planned." }
    try await Task.sleep(for: .milliseconds(500))
    #expect(!main.isRead)

    open.lumkin.threads.isSeen = true
    try await until("It's read") { main.isRead }
    open.leave()
  }

  @Test func signsOut() async throws {
    let (account, open) = try opened(on: await RealLumkin.connected())

    open.follow()
    open.signOut()
    try await until("It's signed out") { account.session == nil }
    #expect(!open.signOutFailed)
    open.leave()
  }

  @Test func saysWhenItCannotSignOut() async throws {
    let (account, open) = try opened(on: .nowhere)

    open.signOut()
    try await until("It says so") { open.signOutFailed }
    #expect(account.session != nil)

    open.forget()
    #expect(account.session == nil)
  }

  @Test func noticesWhenItsSessionEnds() async throws {
    let server = try await RealLumkin.connected()
    let (account, open) = try opened(on: server)

    open.follow()
    try await until("It's connected") { open.lumkin.connection == .connected }
    try await server.end()
    try await until("It's signed out") { account.session == nil }
    #expect(account.endedByLumkin)
  }
}
