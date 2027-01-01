import SwiftUI

private struct Reading: View {
  let main: [ThreadItem]?
  let side: [ThreadItem]?
  let earlier: LiveThread.Earlier
  let connection: LiveLumkin.Connection

  @State private var opened: String?
  @State private var signOutFailed: Bool

  init(
    main: [ThreadItem]? = nil, side: [ThreadItem]? = family,
    earlier: LiveThread.Earlier = .none, connection: LiveLumkin.Connection = .connected,
    opened: String? = nil, signOutFailed: Bool = false
  ) {
    self.main = main
    self.side = side
    self.earlier = earlier
    self.connection = connection
    _opened = State(initialValue: opened)
    _signOutFailed = State(initialValue: signOutFailed)
  }

  var body: some View {
    ReadingScreen(
      main: main.map { Conversation(items: $0, earlier: earlier, edit: { _ in }) },
      side: side.map { Conversation(items: $0) }, opened: opened, connection: connection,
      lumkin: "lumkin.example.com", signOutFailed: $signOutFailed,
      actions: ReadingScreen.Actions(open: { opened = $0 }, close: { opened = nil }))
  }
}

private struct OwnLook: View {
  private let green = Appearance.Colours(
    flame: Appearance.Shades(light: "#3f8f5b", dark: "#5bae78"),
    heart: Appearance.Shades(light: "#c9e2b3", dark: "#dcf0cb"),
    eye: Appearance.Shades(light: "#1f2f24", dark: "#18241c"),
    tint: Appearance.Shades(light: "#d5e6da", dark: "#43564a"))

  var body: some View {
    Reading(main: trip)
      .onAppear {
        KeptAppearance.follow(
          Appearance(
            name: "Ember", colours: green,
            worn: Appearance.Worn(
              behind: "dragon-behind", markings: "dragon-markings", front: "dragon-front")))
      }
  }
}

private struct Arriving: View {
  let reply: String

  @State private var items = kinds

  var body: some View {
    Reading(main: items).task {
      try? await Task.sleep(for: .seconds(3))
      items = kinds.dropLast() + [lumkin("8", reply, steps: [did("workspace__read", notes)])]
    }
  }
}

private struct Scrolling: View {
  @State private var items = trip
  @State private var earlier = LiveThread.Earlier.available
  @State private var earlierChanges = 0
  @State private var opened: String?

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: items, earlierChanges: earlierChanges, earlier: earlier, loadEarlier: loadEarlier,
        showEarlier: showEarlier),
      side: Conversation(items: family), opened: opened, connection: .connected,
      lumkin: "lumkin.example.com", signOutFailed: .constant(false),
      actions: ReadingScreen.Actions(open: { opened = $0 }, close: { opened = nil }))
  }

  private func loadEarlier() {
    earlier = .loading
    Task {
      try? await Task.sleep(for: .milliseconds(500))
      earlier = .ready
    }
  }

  private func showEarlier() {
    let page = (0..<8).flatMap { index in
      [
        you("\(items.count)-\(index)-a", "Question \(items.count + index)"),
        lumkin("\(items.count)-\(index)-b", started),
      ]
    }
    items = page + items
    earlierChanges += 1
    earlier = items.count > 80 ? .none : .available
  }
}

let readingScreen = [
  Case("ReadingScreen/main", Reading(main: trip)),
  Case("ReadingScreen/own-look", OwnLook()),
  Case("ReadingScreen/side-thread", Reading(main: trip, opened: "3")),
  Case(
    "ReadingScreen/side-thread-lost", Reading(main: trip, connection: .lost, opened: "3")),
  Case(
    "ReadingScreen/side-thread-unreachable",
    Reading(main: trip, side: nil, connection: .lost, opened: "3")),
  Case("ReadingScreen/kinds", Reading(main: kinds)),
  Case("ReadingScreen/markdown", Reading(main: markdown)),
  Case("ReadingScreen/steps", Reading(main: stay)),
  Case("ReadingScreen/other-steps", Reading(main: otherSteps)),
  Case("ReadingScreen/lines", Reading(main: lines)),
  Case(
    "ReadingScreen/new-replies",
    Reading(
      main: trip,
      side: family.prefix(3) + [ThreadItem(id: "new", kind: .new)] + family.suffix(3)
        + trip.dropFirst(),
      opened: "3")),
  Case("ReadingScreen/pasted-email", Reading(main: pastedEmail)),
  Case(
    "ReadingScreen/pasted-email-thread",
    Reading(
      main: pastedEmail,
      side: [you("30", innEmail), lumkin("32", "Dinner is the one thing they need by Wednesday.")],
      opened: "3")),
  Case(
    "ReadingScreen/arriving",
    Arriving(reply: "Hakutaka 555 leaves Tokyo at 9:04. Book seats by 5 December.")),
  Case(
    "ReadingScreen/long-reply",
    Arriving(reply: Array(repeating: started, count: 9).joined(separator: "\n\n"))),
  Case("ReadingScreen/scrolling", Scrolling()),
  Case("ReadingScreen/earlier-failed", Reading(main: Array(kinds.prefix(3)), earlier: .failed)),
  Case("ReadingScreen/loading", Reading(connection: .connecting)),
  Case("ReadingScreen/loading-thread", Reading(main: trip, side: nil, opened: "3")),
  Case("ReadingScreen/unreachable", Reading(connection: .lost)),
  Case("ReadingScreen/reconnecting", Reading(main: trip, connection: .lost)),
  Case("ReadingScreen/empty", Reading(main: [])),
  Case("ReadingScreen/sign-out-failed", Reading(main: trip, signOutFailed: true)),
]
