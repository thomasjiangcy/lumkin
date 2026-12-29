import SwiftUI

nonisolated private func event(_ item: ThreadItem) -> ThreadItem {
  var item = item

  switch item.kind {
  case .you(var message):
    message.event = item.id
    item.kind = .you(message)
  case .lumkin(var message):
    message.event = item.id
    item.kind = .lumkin(message)
  default: break
  }
  return item
}

nonisolated private func hasThread(_ item: ThreadItem) -> Bool {
  if case .lumkin(let message) = item.kind { message.thread != nil } else { false }
}

private let long = """
  For the Karuizawa trip, could you put these in the notes:

  Pick up the car at nine, not ten, because the road by the lake closes at noon. \
  Grandma would like a room on the ground floor. Yui can't have nuts, so ask the inn about \
  breakfast before we book, and check whether they can keep the pram somewhere dry.

  And find somewhere for lunch on the way.
  """

private struct Written: View {
  var items = trip
  var draft = ""
  var problem: String?
  var isWorking = false
  var isClosed = false
  var connection = LiveThreads.Connection.connected
  var opened: String?
  var side = family
  var sideDraft = ""
  var startsTyping = false

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: items.map(event),
        writing: Writing(
          draft: .constant(draft), problem: problem, isClosed: isClosed, isWorking: isWorking,
          startsTyping: startsTyping && opened == nil)),
      side: Conversation(
        items: side,
        writing: Writing(draft: .constant(sideDraft), startsTyping: startsTyping)),
      opened: opened, connection: connection, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }
}

private struct Talk {
  var items: [ThreadItem]
  var draft = ""
  var sent = 0
  var isWorking = false
}

private struct Conversing: View {
  @State private var main = Talk(items: trip.map(event))
  @State private var side = Talk(items: family)
  @State private var opened: String?

  var body: some View {
    ReadingScreen(
      main: conversation($main), side: conversation($side, startsTyping: side.items.count == 1),
      opened: opened, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false),
      actions: ReadingScreen.Actions(
        open: { event in
          let parent = main.items.filter { $0.id == event }
          side = Talk(items: parent.contains(where: hasThread) ? family : parent)
          opened = event
        }, close: { opened = nil }))
  }

  private func conversation(_ talk: Binding<Talk>, startsTyping: Bool = false) -> Conversation {
    Conversation(
      items: talk.wrappedValue.items, sent: talk.wrappedValue.sent,
      writing: Writing(
        draft: talk.draft, isWorking: talk.wrappedValue.isWorking, startsTyping: startsTyping,
        send: { send(in: talk) },
        stop: {
          talk.wrappedValue.isWorking = false
          talk.wrappedValue.items.removeLast()
          talk.wrappedValue.items.append(
            ThreadItem(id: "reply-\(talk.wrappedValue.sent)", kind: .stopped))
        }))
  }

  private func send(in talk: Binding<Talk>) {
    let sent = talk.wrappedValue.sent + 1
    let reply = "reply-\(sent)"
    let text = talk.wrappedValue.draft.trimmed

    if talk.wrappedValue.isWorking { talk.wrappedValue.items.removeLast() }
    talk.wrappedValue.draft = ""
    talk.wrappedValue.sent = sent
    talk.wrappedValue.isWorking = true
    talk.wrappedValue.items += [
      event(you("sent-\(sent)", text)), ThreadItem(id: reply, kind: .working(nil)),
    ]
    Task {
      try? await Task.sleep(for: .seconds(4))
      guard talk.wrappedValue.isWorking, talk.wrappedValue.sent == sent else { return }
      talk.wrappedValue.items.removeLast()
      talk.wrappedValue.items.append(event(lumkin(reply, "Done. It's in the notes.")))
      talk.wrappedValue.isWorking = false
    }
  }
}

private let asked = trip + [you("20", "Pick up the car at nine, not ten.")]
private let working = asked + [ThreadItem(id: "21", kind: .working(nil))]

let writing = [
  Case("Writing/try-it", Conversing()),
  Case("Writing/empty-box", Written()),
  Case("Writing/typed", Written(draft: "Pick up the car at nine, not ten.")),
  Case("Writing/long", Written(draft: long)),
  Case("Writing/working", Written(items: working, isWorking: true)),
  Case(
    "Writing/working-typed",
    Written(items: working, draft: "And ask for a child seat.", isWorking: true)),
  Case(
    "Writing/did-not-send",
    Written(
      draft: "Pick up the car at nine, not ten.",
      problem: "That didn't send. Check your connection, and try again.")),
  Case(
    "Writing/offline", Written(draft: "Pick up the car at nine", connection: .lost)),
  Case("Writing/first-message", Written(items: [])),
  Case("Writing/no-provider", Written(items: [], isClosed: true)),
  Case("Writing/thread", Written(opened: "3")),
  Case("Writing/new-thread", Written(opened: "5", side: [trip[4]])),
]
