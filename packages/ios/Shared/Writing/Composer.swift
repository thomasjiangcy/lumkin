import AVFoundation
import Observation

@Observable
final class Composer {
  var draft = "" {
    didSet {
      if isEmpty { tried = [] }
      if draft.isBlank { isChecking = false }
      keep()
    }
  }
  private(set) var isChecking = false
  private(set) var tried: [SentMessage] = []
  private(set) var edited: Asked?

  let attachments: Attachments
  let recorder = Recorder()
  let talking = Talking()
  let shownCards = ShownCards()

  @ObservationIgnored var deliver: ([SentFile], String, _ again: [SentMessage]) -> [SentMessage] = {
    _, _, _ in []
  }
  @ObservationIgnored private let thread: String
  @ObservationIgnored private let drafts: Drafts
  @ObservationIgnored private var waiting: [SentMessage] = []
  @ObservationIgnored private var transcribing: Task<SentFile.Transcript, any Error>?

  init(thread: String, drafts: Drafts, source: FileSource) {
    self.thread = thread
    self.drafts = drafts
    attachments = Attachments(source: source)
    restore()
  }

  var isBusy: Bool { !attachments.isSettled || recorder.state != .idle }

  var problem: String? {
    if attachments.hasTooMany { return Attachments.tooMany }
    if !tried.isEmpty { return String(words: .Words.threadNotSent) }
    return attachments.problem
  }

  func send() {
    let (text, files) = (draft.trimmed, attachments.files)
    guard !text.isEmpty || !files.isEmpty, attachments.canSend else { return }

    hand(text, files)
    attachments.say(nil)
    draft = ""
    edited = nil
  }

  func keep(waiting: [SentMessage]) {
    self.waiting = waiting
    keep()
  }

  func takeBack(_ returned: [SentMessage]) {
    waiting = []
    tried = returned
    attachments.giveBack(returned.flatMap(\.files))
    draft = Self.joined(returned, draft)
    isChecking = false
  }

  func takeBack(reply: SentMessage) {
    tried = [reply] + tried
    draft = Self.joined([reply], draft)
  }

  func add(_ words: String) { draft = draft.isBlank ? words : "\(draft)\n\n\(words)" }

  func edit(_ refused: Asked) {
    edited = refused
    attachments.giveBack(refused.files)
    draft = [refused.text, draft].filter { !$0.isEmpty }.joined(separator: "\n\n")
    isChecking = false
  }

  func drop(arrived: Set<String>) {
    let missing = tried.filter { !arrived.contains($0.key) }
    guard missing.count < tried.count else { return }

    attachments.remove(tried.filter { arrived.contains($0.key) }.flatMap(\.files))
    let returned = Self.joined(tried)
    tried = missing
    if draft == returned {
      draft = Self.joined(missing)
    } else if draft.hasPrefix(returned + "\n\n") {
      draft = Self.joined(missing, String(draft.dropFirst(returned.count + 2)))
    } else {
      keep()
    }
  }

  private func hand(_ text: String, _ files: [SentFile]) {
    let isAgain = text == Self.joined(tried) && files == tried.flatMap(\.files)

    waiting = deliver(files, text, isAgain ? tried : [])
    attachments.remove(files)
  }

  var isEmpty: Bool { draft.isEmpty && attachments.shown.isEmpty }

  private func restore() {
    let kept = drafts.read(thread)

    attachments.giveBack(kept.files)
    attachments.changed = { [weak self] in self?.attachmentsChanged() }
    tried = kept.tried
    draft = kept.text
  }

  private func keep() {
    drafts.save(
      Draft(
        text: Self.joined(waiting, draft), files: waiting.flatMap(\.files) + attachments.files,
        tried: waiting + tried), for: thread)
  }

  private func attachmentsChanged() {
    if isEmpty { tried = [] }
    keep()
  }

  private static func joined(_ messages: [SentMessage], _ draft: String = "") -> String {
    (messages.map(\.text) + [draft]).filter { !$0.isEmpty }.joined(separator: "\n\n")
  }
}

extension Composer {
  func mayRecord() async -> Bool {
    guard attachments.shown.count < Attachments.most else {
      attachments.say(Attachments.tooMany)
      return false
    }
    let isAllowed = await AVAudioApplication.requestRecordPermission()

    attachments.say(isAllowed ? nil : String(words: Sound.notAllowed))
    return isAllowed
  }

  func startRecording() async {
    do {
      try await recorder.start()
    } catch {
      attachments.say(String(words: .Words.filesNotRecorded))
    }
  }

  func stopRecording() async {
    let awake = StaysAwake()
    defer { awake.end() }
    attachments.say(nil)
    do {
      let heard = try await recorder.transcribe { [attachments] recording in
        let transcribing = Task { try await attachments.transcribe(recording) }
        self.transcribing = transcribing
        return try await transcribing.value
      }
      guard let heard else { return }
      guard let words = heard.text?.trimmed, !words.isEmpty else {
        attachments.say(
          String(words: heard.text == nil ? .Words.filesNotTranscribed : .Words.filesNoWords))
        return
      }

      let isAlone = draft.isBlank
      recorder.discard()
      draft = isAlone ? words : "\(draft)\n\n\(words)"
      isChecking = isAlone
    } catch {
      attachments.say(String(words: .Words.filesNotTranscribed))
    }
  }

  func cancelRecording() {
    transcribing?.cancel()
    recorder.discard()
    attachments.say(nil)
  }

  func sendRecording() async {
    guard attachments.canSend, attachments.shown.count < Attachments.most else { return }

    let awake = StaysAwake()
    defer { awake.end() }
    transcribing?.cancel()
    attachments.say(nil)
    let files = attachments.files
    do {
      guard let recorded = try await recorder.send(attachments.upload) else { return }
      hand("", files.filter(attachments.files.contains) + [recorded])
      keep()
    } catch LumkinServer.Failure.unexpected(status: 507) {
      attachments.say(String(words: .Words.filesNoRoom))
    } catch {
      attachments.say(String(words: .Words.threadNotSent))
    }
  }
}
