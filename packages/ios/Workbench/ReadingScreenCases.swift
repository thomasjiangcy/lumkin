import SwiftUI

private func day(_ name: String) -> ThreadItem {
  ThreadItem(id: "day-\(name)", kind: .day(name))
}

func you(
  _ id: String, _ text: String = "", files: [SentFile] = [], thread: ThreadOn? = nil
) -> ThreadItem {
  ThreadItem(id: id, kind: .you(Message(files: files, text: text, thread: thread, at: .now)))
}

func lumkin(
  _ id: String, _ text: String = "", from: String? = nil, steps: [Step] = [],
  about: String? = nil, thread: ThreadOn? = nil
) -> ThreadItem {
  ThreadItem(
    id: id,
    kind: .lumkin(
      Message(
        from: from, steps: steps, text: text, about: about, thread: thread, at: .now)))
}

func did(
  _ tool: String, _ arguments: String = "{}", _ state: Step.State = .done,
  found pages: [ThreadEvent.Page]? = nil, touched file: TouchedFile? = nil
) -> Step {
  Step(
    id: "\(tool) \(arguments)", kind: .tool(words(tool, arguments), state),
    subject: Step.Subject(of: tool, decoded(arguments)), pages: pages, file: file)
}

private func words(_ tool: String, _ arguments: String = "{}") -> ToolWords {
  ToolWords(for: tool, decoded(arguments))
}

private func decoded(_ arguments: String) -> Arguments {
  (try? JSONDecoder().decode(Arguments.self, from: Data(arguments.utf8))) ?? Arguments()
}

private func page(_ site: String, _ title: String) -> ThreadEvent.Page {
  ThreadEvent.Page(url: "https://\(site)/", title: title)
}

private let karuizawa = TouchedFile(
  thread: "main", event: "notes", path: "notes/karuizawa.md", added: 2, removed: 0)

private let stay = [
  day("Today"),
  you("1", "Where could the four of us stay in Karuizawa, near the station?"),
  lumkin(
    "2",
    """
    Two are close and take four in one room:

    - **The Prince**, a five-minute walk, ¥48,000 a night
    - **Hotel Cypress**, ten minutes by bus, ¥39,000 a night

    I added both to your notes.
    """,
    steps: [
      did(
        "web__search", #"{"objective": "family rooms near Karuizawa station"}"#,
        found: [
          page("prince.example.com", "The Prince Karuizawa: rooms"),
          page("cypress.example.com", "Hotel Cypress: family stays"),
          page("inn.example.com", "Station Inn"),
          page("travel.example.com", "Karuizawa hotels for families"),
          page("www.nagano.example.com", "Where to stay near the station"),
          page("lodge.example.com", "Lakeside Lodge"),
          page("birch.example.com", "Pension Birch: rooms"),
          page("walks.example.com", "Karuizawa on foot"),
        ]),
      did(
        "web__fetch", #"{"url": "https://prince.example.com/"}"#,
        found: [page("prince.example.com", "The Prince Karuizawa: rooms")]),
      did(
        "web__fetch", #"{"url": "https://cypress.example.com/"}"#,
        found: [page("cypress.example.com", "Hotel Cypress: family stays")]),
      did("web__fetch", #"{"url": "https://inn.example.com/"}"#, .failed),
      did("workspace__edit", #"{"path": "notes/karuizawa.md"}"#, touched: karuizawa),
    ]),
]

private let otherSteps = [
  day("Today"),
  you("1", "Run the backup, then note when it ran and remind me next week."),
  lumkin(
    "2", "Done. 7 new files were copied, and I'll remind you next Friday.",
    steps: [
      Step(
        id: "thought",
        kind: .thought(
          heading: "Planning the backup",
          text: "The script is in the workspace, so I'll run it and check the notes after.")),
      did("workspace__shell", #"{"command": "./backup.sh --verify --to /Volumes/Archive"}"#),
      did("workspace__read", #"{"path": "notes/backups.md"}"#),
      did("workspace__shell", #"{"command": "./notify.sh"}"#, .failed),
      did("schedule__create_reminder"),
    ]),
]

private func thread(
  _ replies: Int, _ latest: String?, working: Bool = false, unread: Bool = false,
  asking: Bool = false
) -> ThreadOn {
  ThreadOn(
    id: "side", parentEventId: "", replies: replies, latest: latest, working: working,
    unread: unread, asking: asking)
}

private let notes = #"{"path": "notes/karuizawa.md"}"#

private let started = """
  Started `notes/karuizawa.md` with three headings: **Getting there**, **Where to stay** and \
  **Things to do**. Tell me what to add whenever it comes up.
  """

let innEmail = """
  Can you pull the dates and the total out of this?

  From: Tombo-no-yu
  Subject: Your stay in Karuizawa

  Thank you for choosing Tombo-no-yu. We're happy to confirm your booking.

  Arrival: Friday 18 December, from 15:00
  Departure: Sunday 20 December, by 11:00
  Room: Family room on the ground floor, garden side
  Guests: 3 adults and 1 child

  Dinner is served between 17:30 and 19:30. Please tell us by Wednesday which sitting you'd like, and about any allergies. You mentioned nuts, and the kitchen has noted it for breakfast and dinner on both days.

  The road by the lake closes at noon while the bridge is repaired. If you arrive after that, please come by the north gate. There is space for a pram beside the front desk, and it stays dry.

  Room, two nights: ¥88,000
  Dinner, two evenings: ¥36,000
  Bath tax: ¥900
  Total: ¥124,900, to pay when you leave

  You can change or cancel without a fee until Monday 14 December. After that, we charge half of the room.

  We look forward to seeing you.
  """

private let pastedEmail =
  trip + [
    you("30", innEmail),
    lumkin(
      "31",
      "Friday 18 to Sunday 20 December, two nights. The total is **¥124,900**, and you pay when you leave."
    ),
  ]

let trip = [
  day("Yesterday"),
  you("2", "Can you start a notes file for the Karuizawa trip?"),
  lumkin(
    "3", started, steps: [did("workspace__write", notes)],
    thread: thread(4, "The Prince has a family room", unread: true)),
  day("Today"),
  lumkin(
    "5",
    "Dentist at 11:00 in Ebisu. Nothing else until dinner.\n\nRain from three, so take an umbrella.",
    from: "Morning summary"),
  you(
    "6",
    "Add to the notes: Hakutaka 555 leaves Tokyo at 9:04 and gets in at 10:06. Book seats a week ahead."
  ),
  lumkin(
    "7",
    """
    Added under **Getting there**:

    - Hakutaka 555, Tokyo 9:04, arriving Karuizawa 10:06
    - Book seats a week ahead, by 5 December

    The other two headings are still empty.
    """,
    steps: [did("workspace__read", notes), did("workspace__write", notes)]),
]

let family = [
  lumkin("20", started),
  day("Yesterday"),
  you("22", "Where could the four of us stay, near the station?"),
  lumkin(
    "23",
    """
    Two are close and take four in one room:

    - **The Prince**, a five-minute walk, ¥48,000 a night
    - **Hotel Cypress**, ten minutes by bus, ¥39,000 a night
    """,
    steps: [did("web__search", #"{"objective": "family rooms near Karuizawa station"}"#)]),
  you("24", "Does the first one have a family room free on the 12th?"),
  lumkin("25", "Yes. The Prince has a family room left for the 12th."),
]

private let invoice = SentFile(
  hash: "0", mediaType: "application/pdf", size: 182_000, name: "Invoice 0412.pdf")

private let kinds = [
  day("Today"),
  you("2", "Is this the same as last month's?", files: [invoice]),
  lumkin(
    "3", "Nearly. The total is ¥1,200 higher because of the new delivery fee.",
    steps: [
      did("workspace__read", #"{"path": "Invoice 0412.pdf"}"#),
      did("workspace__read", #"{"path": "Invoice 0388.pdf"}"#),
    ]),
  you("4", "How do I run the backup by hand?", thread: thread(1, "It took 40 s")),
  lumkin("5", "From the folder it's in:\n\n```sh\n./backup.sh --to /Volumes/Archive --verify\n```"),
  lumkin("6", "It takes about a minute."),
  you("7", "Read me the trip notes"),
  ThreadItem(id: "8", kind: .working(words("workspace__read", notes))),
]

private let markdown = [
  day("Today"),
  you("1", "How do the two hotels compare?"),
  lumkin(
    "2",
    """
    ## In short
    Both fit four. [The Prince](https://example.com) is closer.

    | | The Prince | Hotel Cypress |
    |---|---|---|
    | A night | ¥48,000 | ¥39,000 |
    | From the station | 5 minutes on foot | 10 minutes by bus |

    1. Book by **5 December**
    2. Ask for:
       - a cot
       - a late check-in

    > Breakfast is only included on weekdays.

    ---
    I can book either one.
    """),
]

private let quota = ModelFailure(
  message: "", reason: "QuotaExhaustedError", resetAt: Date(timeIntervalSince1970: 1_900_000_000),
  provider: "claude_plan")

private let refusal = ModelFailure(
  message: "", reason: "ContentPolicyError", provider: "chatgpt_plan")

private let lines = [
  day("Today"),
  you("1", "Connect my calendar, then find a table for four."),
  lumkin(
    "2", "Go ahead.",
    steps: [did("settings__connect", #"{"service": "google"}"#, .waiting)]),
  ThreadItem(id: "3", kind: .connected("Connected ana@example.com")),
  lumkin(
    "4", "No tables at seven. Eight is free.",
    steps: [
      did("calendar__list_events"),
      did("web__fetch", #"{"url": "https://example.com/tables"}"#, .failed),
      Step(id: "thought", kind: .thought(heading: "Trying later", text: "Seven is full.")),
    ], thread: thread(2, nil, asking: true)),
  lumkin(
    "5", "", from: "Dentist", about: "11:00 to 11:30, at Ebisu",
    thread: thread(0, nil, working: true)),
  you("6", "Book it."),
  ThreadItem(id: "7", kind: .stopped),
  you("8", "Sorry, do book it."),
  ThreadItem(id: "9", kind: .failed(FailureWords(quota, Clock()))),
  you("10", "Tell the dentist I'll be late."),
  ThreadItem(
    id: "11", kind: .failed(FailureWords(refusal, Clock())),
    refused: Asked(text: "Tell the dentist I'll be late.", files: [])),
]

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
