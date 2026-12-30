import Foundation
import Testing

@testable import Lumkin

private let today = "What's on today?"

extension LiveThread {
  fileprivate func write(_ text: String) {
    composer.draft = text
    composer.send()
  }

  var latest: String? {
    items.reversed().compactMap { item in
      switch item.kind {
      case .you(let message), .lumkin(let message): message.event
      default: nil
      }
    }.first
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct WritingTests {
  @Test func showsAMessageAtOnceAndThenItsReply() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let before = lumkin.threads.main.said

      lumkin.threads.main.write("  \(today)\n")
      let yours = lumkin.threads.main.items.dropLast().last?.id
      #expect(lumkin.threads.main.said == before + [today])
      #expect(lumkin.threads.main.composer.draft.isEmpty)
      #expect(lumkin.threads.main.isWorking)

      try await until("The reply shows") {
        lumkin.threads.main.said == before + [today, "Nothing is planned."]
      }
      #expect(lumkin.threads.main.items.contains { $0.id == yours })
      #expect(!lumkin.threads.main.isWorking)
    }
  }

  @Test func sendsTheSameWordsTwiceInOrder() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let before = lumkin.threads.main.said.count

      lumkin.threads.main.write(today)
      lumkin.threads.main.write(today)
      lumkin.threads.main.write("And tomorrow?")
      #expect(lumkin.threads.main.said.dropFirst(before) == [today, today, "And tomorrow?"])

      try await until("They're all answered") {
        !lumkin.threads.main.isSending && !lumkin.threads.main.isWorking
          && lumkin.threads.main.said.last?.hasSuffix(".") == true
      }
      let yours = lumkin.threads.main.said.dropFirst(before).filter { $0.hasSuffix("?") }
      #expect(yours == [today, today, "And tomorrow?"])
      #expect(Set(lumkin.threads.main.items.map(\.id)).count == lumkin.threads.main.items.count)
    }
  }

  @Test func putsARefusedMessageBackToEdit() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let main = lumkin.threads.main

      main.write("Forbidden words.")
      try await until("It says it was refused") { main.items.last?.refused != nil }
      let refused = try #require(main.items.last?.refused)

      main.composer.draft = "Please."
      main.composer.edit(refused)
      #expect(main.composer.draft == "Forbidden words.\n\nPlease.")
      #expect(main.composer.edited == refused)

      main.write(today)
      #expect(main.composer.edited == nil)
      #expect(main.items.allSatisfy { $0.refused == nil })
      try await until("The next one is answered") { !main.isSending && !main.isWorking }
      #expect(main.said.last == "Nothing is planned.")
    }
  }

  @Test func startsAThreadAtItsFirstMessage() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      lumkin.threads.main.write(today)
      try await until("The reply shows") { lumkin.threads.main.said.last == "Nothing is planned." }
      let reply = try #require(lumkin.threads.main.latest)

      lumkin.threads.open(on: reply)
      let side = try #require(lumkin.threads.side)
      #expect(side.said == ["Nothing is planned."])
      let read = try await server.read("main", after: nil)
      #expect(!read.threads.contains { $0.parentEventId == reply })

      side.write("And tomorrow?")
      #expect(side.said == ["Nothing is planned.", "And tomorrow?"])
      try await until("The thread is answered") {
        side.said == ["Nothing is planned.", "And tomorrow?", "Dentist at eleven."]
      }
      try await until("Its line shows") {
        lumkin.threads.main.thread?.latest == "Dentist at eleven."
      }

      lumkin.threads.close()
      lumkin.threads.open(on: reply)
      try await until("It opens again") { lumkin.threads.side?.said.last == "Dentist at eleven." }
    }
  }

  @Test func startsAThreadOnYourOwnMessage() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      lumkin.threads.main.write(today)
      try await until("The reply shows") { lumkin.threads.main.said.last == "Nothing is planned." }
      let yours = lumkin.threads.main.items.compactMap { item in
        if case .you(let message) = item.kind { message.event } else { nil }
      }

      lumkin.threads.open(on: try #require(yours.last))
      lumkin.threads.side?.write("And tomorrow?")
      try await until("The thread is answered") {
        lumkin.threads.side?.said == [today, "And tomorrow?", "Dentist at eleven."]
      }
    }
  }

  @Test func keepsWordsThatDidNotSendForTheNextTimeItOpens() async throws {
    let drafts = try Drafts.some()
    let lost = LiveThreads(server: .nowhere, drafts: drafts).main

    lost.write(today)
    #expect(drafts.read("main").text == today)
    lost.write("And tomorrow?")
    try await until("It gives up") { !lost.isSending }
    #expect(lost.said.isEmpty)
    #expect(lost.problem != nil)
    #expect(lost.composer.draft == "\(today)\n\nAnd tomorrow?")

    let server = try await RealLumkin.connected()
    let latest = try await server.read("main", after: nil).events.last?.seq ?? 0
    var kept = drafts.read("main")
    kept.tried = kept.tried.map { SentMessage(key: $0.key, text: $0.text, after: latest) }
    drafts.save(kept, for: "main")

    try await following(on: server, drafts: drafts) { lumkin in
      let before = lumkin.threads.main.said
      #expect(lumkin.threads.main.composer.draft == kept.text)
      #expect(lumkin.threads.main.problem != nil)

      lumkin.threads.main.composer.send()
      #expect(lumkin.threads.main.problem == nil)
      #expect(lumkin.threads.main.said == before + [today, "And tomorrow?"])
      try await until("They're sent") { !lumkin.threads.main.isSending }
      #expect(drafts.read("main") == Draft())

      for message in kept.tried {
        _ = try await server.say(message.text, key: message.key, in: "main")
      }
      try await until("They're answered") {
        !lumkin.threads.main.isWorking && lumkin.threads.main.said.last?.hasSuffix(".") == true
      }
      let yours = lumkin.threads.main.said.dropFirst(before.count).filter { $0.hasSuffix("?") }
      #expect(yours == [today, "And tomorrow?"])
    }
  }

  @Test func takesBackOnlyWhatDidNotArrive() async throws {
    let server = try await RealLumkin.connected()
    let drafts = try Drafts.some()
    let latest = try await server.read("main", after: nil).events.last?.seq ?? 0
    let arrived = SentMessage(key: UUID().uuidString, text: today, after: latest)
    let missing = SentMessage(key: UUID().uuidString, text: "Buy milk", after: latest)

    drafts.save(
      Draft(text: "\(today)\n\nBuy milk\n\nAnd bread", tried: [arrived, missing]), for: "main")
    _ = try await server.say(today, key: arrived.key, in: "main")

    try await following(on: server, drafts: drafts) { lumkin in
      #expect(lumkin.threads.main.composer.draft == "Buy milk\n\nAnd bread")
      #expect(lumkin.threads.main.problem != nil)
      #expect(drafts.read("main") == Draft(text: "Buy milk\n\nAnd bread", tried: [missing]))
    }
  }

  @Test func emptiesTheBoxOnceItTurnsOutToHaveArrived() async throws {
    let server = try await RealLumkin.connected()
    let drafts = try Drafts.some()

    try await following(on: server, drafts: drafts) { _ in
      let latest = try await server.read("main", after: nil).events.last?.seq ?? 0
      let tried = SentMessage(key: UUID().uuidString, text: today, after: latest)
      drafts.save(Draft(text: today, tried: [tried]), for: "main")
      let reopened = LiveThreads(server: server, drafts: drafts).main
      try await reopened.refresh()
      #expect(reopened.composer.draft == today)

      _ = try await server.say(
        today, key: tried.key, in: "main")
      try await reopened.refresh()
      #expect(reopened.composer.draft.isEmpty)
      #expect(reopened.problem == nil)
      #expect(drafts.read("main") == Draft())
    }
  }

  @Test func doesNotBringDraftsBackAfterTheyAreForgotten() async throws {
    let drafts = try Drafts.some()
    let lost = LiveThreads(server: .nowhere, drafts: drafts).main

    lost.write(today)
    let next = drafts.startOver()
    try await until("It gives up") { !lost.isSending }
    #expect(lost.composer.draft == today)
    #expect(next.read("main") == Draft())
  }

  @Test func followsAThreadStartedElsewhereWhileItIsOpen() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      lumkin.threads.main.write(today)
      try await until("The reply shows") { lumkin.threads.main.said.last == "Nothing is planned." }
      let reply = try #require(lumkin.threads.main.latest)

      lumkin.threads.open(on: reply)
      let started = try await server.startThread(on: reply)
      try await RealLumkin.say("And tomorrow?", in: started)
      try await until("It shows here too") {
        lumkin.threads.side?.said.last == "Dentist at eleven."
      }
    }
  }

  @Test func stopsLumkin() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      lumkin.threads.main.write("Take your time.")
      try await until("It's at work") {
        guard case .working(let doing) = lumkin.threads.main.items.last?.kind else { return false }
        return doing != nil
      }
      await lumkin.threads.main.stop()

      try await until("It stops") { lumkin.threads.main.items.last?.kind == .stopped }
      #expect(!lumkin.threads.main.isWorking)
      #expect(lumkin.threads.main.problem == nil)
    }
  }

  @Test func saysWhenItCouldNotStop() async throws {
    let main = LiveThreads(server: .nowhere, drafts: try .some()).main

    await main.stop()
    #expect(main.problem == "That didn't stop Lumkin. Check your connection, and try again.")
  }
}
