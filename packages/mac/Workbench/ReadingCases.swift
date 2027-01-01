import SwiftUI

private struct OwnLook: View {
  private let green = Appearance.Colours(
    flame: Appearance.Shades(light: "#3f8f5b", dark: "#5bae78"),
    heart: Appearance.Shades(light: "#c9e2b3", dark: "#dcf0cb"),
    eye: Appearance.Shades(light: "#1f2f24", dark: "#18241c"),
    tint: Appearance.Shades(light: "#d5e6da", dark: "#43564a"))

  var body: some View {
    Reading(main: trip, opened: "3")
      .onAppear {
        KeptAppearance.follow(
          Appearance(
            name: "Ember", colours: green,
            worn: Appearance.Worn(
              behind: "dragon-behind", markings: "dragon-markings", front: "dragon-front")))
      }
  }
}

struct Reading: View {
  let main: [ThreadItem]?
  let side: [ThreadItem]?
  let earlier: LiveThread.Earlier
  let connection: LiveLumkin.Connection
  let writing: Writing
  let sideWriting: Writing

  @State private var opened: String?
  @State private var shelf = FileShelf(source: .bundled)

  init(
    main: [ThreadItem]?, side: [ThreadItem]? = family, opened: String? = nil,
    earlier: LiveThread.Earlier = .none, connection: LiveLumkin.Connection = .connected,
    writing: Writing = Writing(draft: .constant("")),
    sideWriting: Writing = Writing(draft: .constant(""))
  ) {
    self.main = main
    self.side = side
    self.earlier = earlier
    self.connection = connection
    self.writing = writing
    self.sideWriting = sideWriting
    _opened = State(initialValue: opened)
  }

  var body: some View {
    ReadingWindow(
      main: main.map {
        Conversation(items: $0, earlier: earlier, edit: { _ in }, writing: writing)
      },
      side: side.map { Conversation(items: $0, writing: sideWriting) }, opened: opened,
      connection: connection,
      lumkin: "lumkin.example.com", open: { opened = $0 },
      close: { opened = nil }
    )
    .environment(shelf)
  }
}

private struct PointedAt: View {
  @State private var shelf = FileShelf(source: .bundled)

  private let messages = [
    Message(text: "Yes", at: .now),
    Message(text: "Can you start a notes file for the Karuizawa trip?", at: .now),
    Message(text: started, thread: thread(2, nil), at: .now),
  ]

  var body: some View {
    VStack(spacing: .space64) {
      ForEach(messages.indices, id: \.self) { index in
        let mine = index < 2

        Bubble(
          id: "\(index)", message: messages[index], mine: mine, last: true, selected: false,
          open: {}, toggle: { _, change in change() }
        )
        .modifier(MessageBar(message: messages[index], open: {}, isShown: true))
        .frame(width: 560, alignment: mine ? .trailing : .leading)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(.bg)
    .environment(shelf)
    .environment(FileOpener())
  }
}

let reading = [
  Case("Reading/own-look", OwnLook()),
  Case("Reading/main", Reading(main: trip)),
  Case("Reading/pointed-at", PointedAt()),
  Case("Reading/thread", Reading(main: trip, opened: "3")),
  Case("Reading/kinds", Reading(main: kinds)),
  Case("Reading/markdown", Reading(main: markdown)),
  Case("Reading/steps", Reading(main: stay)),
  Case("Reading/other-steps", Reading(main: otherSteps)),
  Case("Reading/lines", Reading(main: lines)),
  Case("Reading/pasted-email", Reading(main: pastedEmail)),
  Case("Reading/earlier-failed", Reading(main: Array(kinds.prefix(3)), earlier: .failed)),
  Case("Reading/loading", settles: 1500, Reading(main: nil, connection: .connecting)),
  Case("Reading/loading-thread", settles: 1500, Reading(main: trip, side: nil, opened: "3")),
  Case("Reading/unreachable", Reading(main: nil, connection: .lost)),
  Case("Reading/empty", Reading(main: [])),
]
