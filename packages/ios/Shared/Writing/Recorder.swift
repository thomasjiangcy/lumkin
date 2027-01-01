import AVFoundation

protocol Microphone: AnyObject {
  var isMeteringEnabled: Bool { get set }
  var isRecording: Bool { get }
  var currentTime: TimeInterval { get }

  func record(forDuration duration: TimeInterval) -> Bool
  func updateMeters()
  func averagePower(forChannel channel: Int) -> Float
  func stop()
}

extension AVAudioRecorder: Microphone {}

@Observable final class Recorder {
  enum State {
    case idle, recording, held, transcribing, sending
  }

  static var microphone: (URL, [String: Any]) throws -> any Microphone =
    AVAudioRecorder.init(url:settings:)
  static let beat: TimeInterval = 1 / 30
  private static let behind: TimeInterval = 0.1
  static let shortest: TimeInterval = 1
  static let longest: TimeInterval = 30 * 60

  private(set) var state = State.idle {
    didSet {
      if state == .recording || state == .transcribing {
        Self.busy.insert(ObjectIdentifier(self))
      } else {
        Self.busy.remove(ObjectIdentifier(self))
      }
      StaysAwake.keepScreenOn(!Self.busy.isEmpty)
    }
  }
  @ObservationIgnored private(set) var levels: [Double] = []
  private(set) var length: TimeInterval = 0
  private(set) var isLongEnough = false
  private(set) var isPlaying = false
  private(set) var playedTo: TimeInterval?

  private static weak var current: Recorder?
  private static var busy: Set<ObjectIdentifier> = []
  @ObservationIgnored private var startedAt: Date?
  @ObservationIgnored private var place: URL?
  @ObservationIgnored private var recorder: (any Microphone)?
  @ObservationIgnored private var player: AVAudioPlayer?
  @ObservationIgnored private var turn = 0
  @ObservationIgnored private var following: [Task<Void, Never>] = []

  init() {}

  init(_ state: State, levels: [Double], length: TimeInterval) {
    self.state = state
    self.levels = levels
    self.length = length
    isLongEnough = true
  }

  isolated deinit { discard() }

  var canSend: Bool { isLongEnough && state != .sending }

  func heard(at now: Date) -> TimeInterval {
    let all = Double(levels.count) * Self.beat
    guard state == .recording, let startedAt else { return max(all - Self.behind, 0) }

    return min(max(now.timeIntervalSince(startedAt) - Self.behind, 0), all)
  }

  func start() async throws {
    guard state == .idle else { return }

    let place = try placeAside(named: "Audio.m4a")
    takeOver()
    levels = []
    startedAt = nil
    length = 0
    self.place = place
    state = .recording
    following = Sound.whenInterrupted { [weak self] in self?.hold() }

    do {
      try await Sound.shared.take(toRecord: true)
      guard self.place == place else {
        if state == .idle { letGoOfSound() }
        return
      }

      let recorder = try Self.microphone(
        place,
        [
          AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 24_000, AVNumberOfChannelsKey: 1,
          AVEncoderBitRateKey: 48_000,
        ])
      recorder.isMeteringEnabled = true
      guard recorder.record(forDuration: Self.longest) else { throw CocoaError(.fileWriteUnknown) }

      self.recorder = recorder
      follow(recorder)
    } catch {
      if self.place == place { discard() }
      if state == .idle { letGoOfSound() }
      throw error
    }
  }

  static func holdCurrent(whilePlaying: Bool = false) {
    current?.hold(whilePlaying: whilePlaying)
  }

  func hold(whilePlaying: Bool = false) {
    pausePlaying(lettingGo: !whilePlaying)
    guard state == .recording else { return }

    stopRecording(lettingGo: !whilePlaying)
    state = .held
    if !isLongEnough { discard() }
  }

  func discard() {
    pausePlaying()
    rewind()
    stopRecording()
    if let place { try? FileManager.default.removeItem(at: place.deletingLastPathComponent()) }
    place = nil
    state = .idle
    isLongEnough = false
  }

  func togglePlaying() async {
    if isPlaying { return pausePlaying() }
    guard state == .held, let place else { return }

    takeOver()
    turn += 1
    let turn = turn
    isPlaying = true
    playedTo = playedTo ?? 0
    try? await Sound.shared.take(toRecord: false)
    guard isPlaying, turn == self.turn else { return }

    let player = player ?? (try? AVAudioPlayer(contentsOf: place))
    self.player = player
    if let player, player.play() {
      while isPlaying, turn == self.turn, player.isPlaying {
        playedTo = player.currentTime
        try? await Task.sleep(for: .milliseconds(100))
      }
      guard isPlaying, turn == self.turn else { return }
    }
    pausePlaying()
    if player?.currentTime ?? 0 == 0 { rewind() }
  }

  func send(_ upload: (PreparedFile) async throws -> SentFile) async throws -> SentFile? {
    guard canSend, let sent = try await hand(to: upload, as: .sending) else { return nil }

    discard()
    return sent
  }

  func transcribe(
    _ ask: (PreparedFile) async throws -> SentFile.Transcript
  ) async throws -> SentFile.Transcript? {
    guard canSend, state != .transcribing else { return nil }

    return try await hand(to: ask, as: .transcribing)
  }

  private func hand<Answer>(
    to work: (PreparedFile) async throws -> Answer, as busy: State
  ) async throws -> Answer? {
    guard let place else { return nil }

    hold()
    state = busy
    do {
      let answer = try await work(
        PreparedFile(
          place: place,
          file: SentFile(
            mediaType: "audio/mp4",
            size: try place.resourceValues(forKeys: [.fileSizeKey]).fileSize,
            seconds: Int(length.rounded()), recorded: true)))
      guard self.place == place, state == busy else { return nil }
      state = .held
      return answer
    } catch {
      guard self.place == place, state == busy else { return nil }
      state = .held
      throw error
    }
  }

  private func takeOver() {
    if Self.current !== self { Self.holdCurrent(whilePlaying: true) }
    Self.current = self
  }

  private func follow(_ recorder: any Microphone) {
    following.append(
      Task { [weak self] in
        while recorder.isRecording {
          self?.measure(recorder)
          try? await Task.sleep(for: .seconds(Self.beat))
        }
        if !Task.isCancelled { self?.hold() }
      })
  }

  private func measure(_ recorder: any Microphone) {
    recorder.updateMeters()
    let now = recorder.currentTime
    let level = Double(min(max((recorder.averagePower(forChannel: 0) + 50) / 40, 0), 1))
    while Double(levels.count) * Self.beat <= now { levels.append(level) }
    startedAt = startedAt ?? .now.addingTimeInterval(-now)
    if Int(now) != Int(length) { grow(to: now) }
  }

  private func grow(to length: TimeInterval) {
    self.length = length
    if !isLongEnough && length >= Self.shortest { isLongEnough = true }
  }

  private func stopRecording(lettingGo: Bool = true) {
    following.forEach { $0.cancel() }
    following = []
    guard let recorder else { return }

    if recorder.isRecording { grow(to: recorder.currentTime) }
    recorder.stop()
    self.recorder = nil
    if lettingGo {
      letGoOfSound()
    } else {
      Sound.beReadyToPlay()
    }
  }

  private func pausePlaying(lettingGo: Bool = true) {
    guard isPlaying else { return }

    isPlaying = false
    player?.pause()
    if lettingGo { letGoOfSound() }
  }

  private func rewind() {
    player = nil
    playedTo = nil
  }

  private func letGoOfSound() {
    Sound.beReadyToPlay()
    Task.immediate { await Sound.shared.letGo() }
  }
}
