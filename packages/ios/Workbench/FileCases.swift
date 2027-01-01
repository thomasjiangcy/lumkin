import AVFoundation
import SwiftUI

private func sample(_ name: String, _ type: String) -> URL? {
  Bundle.main.url(forResource: name, withExtension: type)
}

func picture(_ name: String) -> CGImage? {
  sample(name, "jpg").flatMap { UIImage(contentsOfFile: $0.path)?.cgImage }
}

nonisolated private let dusk = SentFile(
  hash: "dusk", mediaType: "image/jpeg", size: 58_000, name: "IMG_0412.jpg")
nonisolated private let larches = SentFile(
  hash: "larches", mediaType: "image/jpeg", size: 94_000, name: "IMG_0413.jpg")
nonisolated private let walk = SentFile(
  hash: "steps", mediaType: "video/mp4", size: 4_200_000, name: "IMG_0414.mov", seconds: 3)
nonisolated private let quote = SentFile(
  hash: "quote", mediaType: "application/pdf", size: 184_000, name: "hotel-quote.pdf")
nonisolated private let packing = SentFile(
  hash: "packing", mediaType: "text/plain", size: 1_200, name: "packing-list.txt")

nonisolated private func spoken(_ hash: String, _ seconds: Int, _ words: SentFile.Transcript?)
  -> SentFile
{
  SentFile(
    hash: "chime-\(hash)", mediaType: "audio/mp4", size: 60_000, seconds: seconds, recorded: true,
    transcript: words)
}

private let remember = """
  Oh, before I forget, can you put the cake down for Friday? It's the one from the place by the \
  station, not the usual one, and they close at six. Grandma's arriving on the four o'clock \
  train, so if you could remind me at about two to leave the house, that would be great. And \
  ask Yui whether she still wants the small candles.
  """

private let photos = [
  you("1", "Which has the better view?", files: [dusk]),
  lumkin("2", "This one, looking across the lake. It's the side the family room faces."),
  you("3", files: [dusk, larches]),
  you("4", "And the three from this morning", files: [larches, dusk, larches]),
  lumkin("5", "The larches are at their best this week."),
]

private let many = [
  you("1", "All of the walk", files: [dusk, larches, larches, dusk, larches, dusk, walk, dusk]),
  lumkin("2", "Lovely. Eight in all. Shall I put them with the trip notes?"),
  you("3", files: [larches]),
]

private let arriving = [
  you(
    "1", "Which of these has the better price?",
    files: [
      SentFile(mediaType: "application/pdf", name: "hotel-quote.pdf", awaited: true),
      SentFile(mediaType: "audio/ogg", seconds: 12, recorded: true, awaited: true),
      SentFile(mediaType: "video/quicktime", name: "onsen-walk.mov", seconds: 95, awaited: true),
    ])
]

private let videos = [
  you("1", "The walk up to the onsen", files: [walk]),
  lumkin("2", "It looks steep near the top. Grandma may prefer the bus."),
  you("3", files: [walk, larches]),
]

private let documents = [
  you("1", "Which of these has the better price?", files: [quote, packing]),
  lumkin("2", "The quote is ¥38,000 a night with breakfast."),
  you("3", files: [quote]),
  you("4", "And this one", files: [dusk, quote]),
  lumkin("5", "The first one is cheaper, and the room faces the lake."),
]

private let heard = [
  you("1", files: [spoken("a", 12, SentFile.Transcript(text: "What time does the inn open?"))]),
  lumkin("2", "At three on Friday."),
  you("3", files: [spoken("b", 12, SentFile.Transcript(text: remember))]),
  lumkin("4", "The cake is in for Friday, and I'll remind you at two."),
  you("5", files: [spoken("c", 12, nil)]),
  ThreadItem(id: "6", kind: .working(nil)),
]

private let filmed = SentFile(
  hash: "steps", mediaType: "video/mp4", size: 4_200_000, seconds: 12, recorded: true,
  transcript: SentFile.Transcript(text: "Look how steep it gets up here."))

private let spokenVideo = [
  you("1", files: [filmed]),
  lumkin("2", "It does look steep. Grandma may prefer the bus."),
]

nonisolated private func sent(_ id: String, _ text: String, _ files: SentFile...) -> ThreadItem {
  ThreadItem(id: id, kind: .lumkin(Message(files: files, text: text)))
}

private let sending = ToolWords(.Words.stepsSendFilesDoing, .Words.stepsSendFilesDone)

private let fromLumkin = [
  you("1", "Can you send me the quote and the picture of the lake?"),
  sent("2", "", dusk, quote),
  lumkin("3", "Here are both. The quote is good until Friday."),
  you("4", "And read me the packing list"),
  sent(
    "5", "", spoken("a", 12, SentFile.Transcript(text: "Two jumpers, the blue coat, and boots."))),
]

private let fromLumkinWithSteps = [
  you("1", "Can you send me the quote and the picture of the lake?"),
  ThreadItem(
    id: "2",
    kind: .lumkin(Message(steps: [Step(id: "2", kind: .tool(sending, .done))]))),
  sent("3", "", dusk, quote),
  ThreadItem(id: "4", kind: .working(nil)),
]

private let replies = ThreadOn(
  id: "side", parentEventId: "", replies: 2, latest: "The one on the left faces the lake.",
  working: false, unread: false, asking: false)

private let withThread = [
  you("1", files: [dusk, larches], thread: replies),
  you("2", files: [quote], thread: replies),
]

private let noWords = [
  you("1", files: [spoken("a", 12, SentFile.Transcript(text: ""))]),
  lumkin("2", "I couldn't hear anyone speaking in that one."),
  you("3", files: [spoken("b", 12, SentFile.Transcript(missing: "unusable"))]),
  lumkin("4", "I couldn't listen to that just now. Could you type it?"),
]

private func attached(_ id: String, _ state: Attached.State = .ready) -> Attached {
  switch id {
  case "dusk", "larches":
    Attached(
      id: id, name: "\(id).jpg", about: "", photo: picture(id), isPicture: true, state: state)
  case "steps":
    Attached(
      id: id, name: "onsen-walk.mov", about: "1:35 · 4.2 MB", photo: picture("larches"),
      isPicture: true, isVideo: true, state: state)
  default: Attached(id: id, name: "hotel-quote.pdf", about: "PDF · 184 KB", state: state)
  }
}

private struct Shown: View {
  var items = trip
  var draft = ""
  var attached: [Attached] = []
  var problem: String?

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: items,
        writing: Writing(
          draft: .constant(draft), problem: problem, attached: attached)),
      side: nil, opened: nil, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions()
    )
  }
}

extension FileSource {
  private static func place(of file: SentFile) -> URL? {
    switch file.hash {
    case let hash? where hash.hasPrefix("chime"): sample("chime", "m4a")
    case let hash? where hash.hasPrefix("/"): URL(filePath: hash)
    case let hash?: ["jpg", "png", "mp4", "pdf", "txt"].compactMap { sample(hash, $0) }.first
    case nil: nil
    }
  }

  static let bundled = FileSource { file in
    guard let place = place(of: file) else { throw CocoaError(.fileNoSuchFile) }
    return place
  } touched: { file in
    let place = URL.temporaryDirectory.appending(path: file.name)
    try Data("# Karuizawa\n\n- The Prince, a five-minute walk\n- Hotel Cypress, by bus\n".utf8)
      .write(to: place)
    return place
  } asset: { file in
    place(of: file).map { AVURLAsset(url: $0) }
  } upload: { prepared, told in
    for step in 1...8 {
      try await Task.sleep(for: .milliseconds(200))
      told(Double(step) / 8)
    }
    let place = URL.temporaryDirectory.appending(
      path: "\(UUID().uuidString)-\(prepared.place.lastPathComponent)")
    try FileManager.default.copyItem(at: prepared.place, to: place)
    var file = prepared.file
    file.hash = place.path(percentEncoded: false)
    return file
  } transcribe: { _ in
    SentFile.Transcript(missing: "unavailable")
  }

  static let stuck = FileSource { _ in
    try await Task.sleep(for: .seconds(3600))
    throw CocoaError(.fileNoSuchFile)
  } touched: { _ in
    try await Task.sleep(for: .seconds(3600))
    throw CocoaError(.fileNoSuchFile)
  } asset: { _ in
    nil
  } upload: { prepared, _ in
    prepared.file
  } transcribe: { _ in
    SentFile.Transcript(missing: "unavailable")
  }
}

private struct Stuck: View {
  let items: [ThreadItem]

  @State private var shelf = FileShelf(source: .stuck)

  var body: some View { Shown(items: items).environment(shelf) }
}

private struct Sending: View {
  @State private var arrived = 0

  private static let asked = [
    you("1", "Can you send me the quote and the picture of the lake?")
  ]
  private static let stages = [
    asked + [ThreadItem(id: "1-0", kind: .working(sending))],
    asked + [sent("2", "", dusk, quote), ThreadItem(id: "2-0", kind: .working(nil))],
    asked + [
      sent("2", "", dusk, quote), lumkin("2-0", "Here are both. The quote is good until Friday."),
    ],
  ]

  var body: some View {
    Shown(items: Self.stages[arrived])
      .task {
        while !Task.isCancelled {
          try? await Task.sleep(for: .seconds(1.5))
          arrived = (arrived + 1) % Self.stages.count
        }
      }
  }
}

private struct Dropping: View {
  var body: some View { Shown().overlay { DropVeil(isShown: true) } }
}

private struct Trying: View {
  @State private var items: [ThreadItem]
  @State private var draft = ""
  @State private var sent = 0
  @State private var attachments = Attachments(source: .bundled)

  init(items: [ThreadItem] = trip) { _items = State(initialValue: items) }

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: items, sent: sent,
        writing: Writing(
          draft: $draft, problem: attachments.problem, send: send, attached: attachments.shown,
          attaching: Attaching(
            add: attachments.add, remove: attachments.remove, retry: attachments.retry,
            say: attachments.say))),
      side: nil, opened: nil, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions()
    )
  }

  private func send() {
    sent += 1
    items.append(you("sent-\(sent)", draft.trimmed, files: attachments.files))
    draft = ""
    attachments.discard()
  }
}

let files = [
  Case("Files/try-it", Trying()),
  Case("Files/try-opening", Trying(items: many)),
  Case(
    "Files/adding",
    Shown(
      draft: "Which of these has the better view from the room?",
      attached: [
        attached("dusk"), attached("larches", .uploading(0.4)), attached("quote", .uploading(0.7)),
      ])),
  Case(
    "Files/added",
    Shown(attached: [attached("dusk"), attached("larches"), attached("steps"), attached("quote")])),
  Case(
    "Files/failed",
    Shown(
      draft: "Here's the walk",
      attached: [
        attached("dusk"), attached("quote", .failed("Didn't upload. Try again", canRetry: true)),
      ])),
  Case(
    "Files/too-large",
    Shown(
      draft: "Here's the walk",
      attached: [attached("steps", .failed("Too large: at most 1 GB", canRetry: false))])),
  Case("Files/photos", Shown(items: photos)),
  Case("Files/photos-loading", Stuck(items: photos)),
  Case("Files/many", Shown(items: many)),
  Case("Files/videos", Shown(items: videos)),
  Case("Files/documents", Shown(items: documents)),
  Case("Files/arriving", Shown(items: arriving)),
  Case("Files/documents-opening", Stuck(items: documents)),
  Case("Files/audio", Shown(items: heard)),
  Case("Files/spoken-video", Shown(items: spokenVideo)),
  Case("Files/from-lumkin", Shown(items: fromLumkin)),
  Case("Files/from-lumkin-with-steps", Shown(items: fromLumkinWithSteps)),
  Case("Files/from-lumkin-arriving", Sending()),
  Case("Files/with-thread", Shown(items: withThread)),
  Case("Files/dropping", Dropping()),
  Case("Files/no-words", Shown(items: noWords)),
]
