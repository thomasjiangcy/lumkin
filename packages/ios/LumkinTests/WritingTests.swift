import Foundation
import Testing

@testable import Lumkin

private let today = "What's on today?"

private func nowhere() throws -> Session {
  Session(address: try #require(ServerAddress("http://localhost:9")), token: "none")
}

extension LiveThread {
  fileprivate func write(_ text: String) {
    draft = text
    send()
  }

  fileprivate var latest: String? {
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
    try await following(as: RealLumkin.session()) { threads in
      let before = threads.main.said

      threads.main.write("  \(today)\n")
      let yours = threads.main.items.dropLast().last?.id
      #expect(threads.main.said == before + [today])
      #expect(threads.main.draft.isEmpty)
      #expect(threads.main.isWorking)

      try await until("The reply shows") {
        threads.main.said == before + [today, "Nothing is planned."]
      }
      #expect(threads.main.items.contains { $0.id == yours })
      #expect(!threads.main.isWorking)
    }
  }

  @Test func sendsTheSameWordsTwiceInOrder() async throws {
    try await following(as: RealLumkin.session()) { threads in
      let before = threads.main.said.count

      threads.main.write(today)
      threads.main.write(today)
      threads.main.write("And tomorrow?")
      #expect(threads.main.said.dropFirst(before) == [today, today, "And tomorrow?"])

      try await until("They're all answered") {
        !threads.main.isSending && !threads.main.isWorking
          && threads.main.said.last?.hasSuffix(".") == true
      }
      let yours = threads.main.said.dropFirst(before).filter { $0.hasSuffix("?") }
      #expect(yours == [today, today, "And tomorrow?"])
      #expect(Set(threads.main.items.map(\.id)).count == threads.main.items.count)
    }
  }

  @Test func startsAThreadAtItsFirstMessage() async throws {
    let session = try await RealLumkin.session()

    try await following(as: session) { threads in
      threads.main.write(today)
      try await until("The reply shows") { threads.main.said.last == "Nothing is planned." }
      let reply = try #require(threads.main.latest)

      threads.open(on: reply)
      let side = try #require(threads.side)
      #expect(side.said == ["Nothing is planned."])
      let read = try await LumkinServer(address: session.address).read(
        "main", after: nil, as: session)
      #expect(!read.threads.contains { $0.parentEventId == reply })

      side.write("And tomorrow?")
      #expect(side.said == ["Nothing is planned.", "And tomorrow?"])
      try await until("The thread is answered") {
        side.said == ["Nothing is planned.", "And tomorrow?", "Dentist at eleven."]
      }
      try await until("Its line shows") { threads.main.thread?.latest == "Dentist at eleven." }

      threads.close()
      threads.open(on: reply)
      try await until("It opens again") { threads.side?.said.last == "Dentist at eleven." }
    }
  }

  @Test func startsAThreadOnYourOwnMessage() async throws {
    try await following(as: RealLumkin.session()) { threads in
      threads.main.write(today)
      try await until("The reply shows") { threads.main.said.last == "Nothing is planned." }
      let yours = threads.main.items.compactMap { item in
        if case .you(let message) = item.kind { message.event } else { nil }
      }

      threads.open(on: try #require(yours.last))
      threads.side?.write("And tomorrow?")
      try await until("The thread is answered") {
        threads.side?.said == [today, "And tomorrow?", "Dentist at eleven."]
      }
    }
  }

  @Test func keepsWordsThatDidNotSendForTheNextTimeItOpens() async throws {
    let drafts = try Drafts.some()
    let lost = LiveThreads(session: try nowhere(), drafts: drafts).main

    lost.write(today)
    #expect(drafts.read("main").text == today)
    lost.write("And tomorrow?")
    try await until("It gives up") { !lost.isSending }
    #expect(lost.said.isEmpty)
    #expect(lost.problem != nil)
    #expect(lost.draft == "\(today)\n\nAnd tomorrow?")

    let session = try await RealLumkin.session()
    let server = LumkinServer(address: session.address)
    let latest = try await server.read("main", after: nil, as: session).events.last?.seq ?? 0
    var kept = drafts.read("main")
    kept.tried = kept.tried.map { SentMessage(key: $0.key, text: $0.text, after: latest) }
    drafts.save(kept, for: "main")

    try await following(as: session, drafts: drafts) { threads in
      let before = threads.main.said
      #expect(threads.main.draft == kept.text)
      #expect(threads.main.problem != nil)

      threads.main.send()
      #expect(threads.main.problem == nil)
      #expect(threads.main.said == before + [today, "And tomorrow?"])
      try await until("They're sent") { !threads.main.isSending }
      #expect(drafts.read("main") == Draft())

      for message in kept.tried {
        _ = try await server.say(message.text, key: message.key, in: "main", as: session)
      }
      try await until("They're answered") {
        !threads.main.isWorking && threads.main.said.last?.hasSuffix(".") == true
      }
      let yours = threads.main.said.dropFirst(before.count).filter { $0.hasSuffix("?") }
      #expect(yours == [today, "And tomorrow?"])
    }
  }

  @Test func takesBackOnlyWhatDidNotArrive() async throws {
    let session = try await RealLumkin.session()
    let server = LumkinServer(address: session.address)
    let drafts = try Drafts.some()
    let latest = try await server.read("main", after: nil, as: session).events.last?.seq ?? 0
    let arrived = SentMessage(key: UUID().uuidString, text: today, after: latest)
    let missing = SentMessage(key: UUID().uuidString, text: "Buy milk", after: latest)

    drafts.save(
      Draft(text: "\(today)\n\nBuy milk\n\nAnd bread", tried: [arrived, missing]), for: "main")
    _ = try await server.say(today, key: arrived.key, in: "main", as: session)

    try await following(as: session, drafts: drafts) { threads in
      #expect(threads.main.draft == "Buy milk\n\nAnd bread")
      #expect(threads.main.problem != nil)
      #expect(drafts.read("main") == Draft(text: "Buy milk\n\nAnd bread", tried: [missing]))
    }
  }

  @Test func emptiesTheBoxOnceItTurnsOutToHaveArrived() async throws {
    let session = try await RealLumkin.session()
    let drafts = try Drafts.some()

    try await following(as: session, drafts: drafts) { threads in
      let latest =
        try await LumkinServer(address: session.address)
        .read("main", after: nil, as: session).events.last?.seq ?? 0
      let tried = SentMessage(key: UUID().uuidString, text: today, after: latest)
      drafts.save(Draft(text: today, tried: [tried]), for: "main")
      let reopened = LiveThread(main: session, drafts: drafts)
      try await reopened.refresh()
      #expect(reopened.draft == today)

      _ = try await LumkinServer(address: session.address).say(
        today, key: tried.key, in: "main", as: session)
      try await reopened.refresh()
      #expect(reopened.draft.isEmpty)
      #expect(reopened.problem == nil)
      #expect(drafts.read("main") == Draft())
    }
  }

  @Test func doesNotBringDraftsBackAfterTheyAreForgotten() async throws {
    let drafts = try Drafts.some()
    let lost = LiveThreads(session: try nowhere(), drafts: drafts).main

    lost.write(today)
    let next = drafts.startOver()
    try await until("It gives up") { !lost.isSending }
    #expect(lost.draft == today)
    #expect(next.read("main") == Draft())
  }

  @Test func followsAThreadStartedElsewhereWhileItIsOpen() async throws {
    let session = try await RealLumkin.session()
    let server = LumkinServer(address: session.address)

    try await following(as: session) { threads in
      threads.main.write(today)
      try await until("The reply shows") { threads.main.said.last == "Nothing is planned." }
      let reply = try #require(threads.main.latest)

      threads.open(on: reply)
      let started = try await server.startThread(on: reply, as: session)
      try await RealLumkin.say("And tomorrow?", in: started)
      try await until("It shows here too") { threads.side?.said.last == "Dentist at eleven." }
    }
  }

  @Test func stopsLumkin() async throws {
    try await following(as: RealLumkin.session()) { threads in
      threads.main.write("Take your time.")
      try await until("It's at work") {
        guard case .working(let doing) = threads.main.items.last?.kind else { return false }
        return doing != nil
      }
      await threads.main.stop()

      try await until("It stops") { threads.main.items.last?.kind == .stopped }
      #expect(!threads.main.isWorking)
      #expect(threads.main.problem == nil)
    }
  }

  @Test func saysWhenItCouldNotStop() async throws {
    let main = LiveThreads(session: try nowhere(), drafts: try .some()).main

    await main.stop()
    #expect(main.problem == "That didn't stop Lumkin. Check your connection, and try again.")
  }
}
