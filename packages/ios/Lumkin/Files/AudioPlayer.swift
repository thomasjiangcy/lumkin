import AVFoundation

@Observable final class AudioPlayer {
  private var current: String?
  private var played: [String: TimeInterval] = [:]
  private var measured: [String: TimeInterval] = [:]
  private var failed: Set<String> = []

  @ObservationIgnored var beforePlaying: () -> Void = {}
  @ObservationIgnored private let source: FileSource
  @ObservationIgnored private var player: AVPlayer?
  @ObservationIgnored private var ticks: Any?
  @ObservationIgnored private var turn = 0
  @ObservationIgnored private var following: [Task<Void, Never>] = []
  @ObservationIgnored private var seeks = 0

  init(source: FileSource) {
    self.source = source
    guard !AVPlayer.isObservationEnabled else { return }

    AVPlayer.isObservationEnabled = true
    try? AVAudioSession.sharedInstance().setCategory(.playback)
  }

  isolated deinit {
    following.forEach { $0.cancel() }
    if let ticks { player?.removeTimeObserver(ticks) }
  }

  func isPlaying(_ file: SentFile) -> Bool {
    file.hash != nil && file.hash == current && player?.timeControlStatus != .paused
  }

  func at(_ file: SentFile) -> TimeInterval { file.hash.flatMap { played[$0] } ?? 0 }

  func length(of file: SentFile) -> TimeInterval {
    file.seconds.map(TimeInterval.init) ?? file.hash.flatMap { measured[$0] } ?? 0
  }

  func couldNotPlay(_ file: SentFile) -> Bool { file.hash.map(failed.contains) ?? false }

  func measure(_ file: SentFile) async {
    guard file.seconds == nil, let hash = file.hash, measured[hash] == nil,
      let length = try? await source.asset(file)?.load(.duration), length.isNumeric
    else { return }

    measured[hash] = length.seconds
  }

  func toggle(_ file: SentFile) {
    if isPlaying(file) {
      stop()
    } else {
      play(file)
    }
  }

  func pause() {
    turn += 1
    player?.pause()
  }

  func stop() {
    pause()
    let stopped = turn
    Task {
      try? await Task.sleep(for: .seconds(0.5))
      if turn == stopped { await Self.letOthersPlay() }
    }
  }

  func stop(_ file: SentFile) {
    if isPlaying(file) { stop() }
  }

  func seek(_ file: SentFile, to seconds: TimeInterval) {
    guard let hash = file.hash else { return }

    played[hash] = seconds
    if hash == current { seek(to: seconds) }
  }

  private func seek(to seconds: TimeInterval) {
    seeks += 1
    Task {
      await player?.seek(
        to: CMTime(seconds: seconds, preferredTimescale: 600), toleranceBefore: .zero,
        toleranceAfter: .zero)
      seeks -= 1
    }
  }

  private func readyPlayer() -> AVPlayer {
    if let player { return player }

    let made = AVPlayer()
    player = made
    ticks = made.addPeriodicTimeObserver(
      forInterval: CMTime(value: 1, timescale: 10), queue: .main
    ) { [weak self] time in
      MainActor.assumeIsolated { self?.tell(at: time.seconds) }
    }
    return made
  }

  private func play(_ file: SentFile) {
    beforePlaying()
    let player = readyPlayer()
    turn += 1
    if let hash = file.hash, hash != current, let asset = source.asset(file) {
      let item = AVPlayerItem(asset: asset)
      failed.remove(hash)
      current = hash
      player.replaceCurrentItem(with: item)
      if let at = played[hash], at > 0 { seek(to: at) }
      follow(item, of: hash)
    }
    player.play()
  }

  private func follow(_ item: AVPlayerItem, of hash: String) {
    following.forEach { $0.cancel() }
    following = [
      Task { [weak self] in
        for await status in Observations({ item.status }) where status == .failed {
          self?.fail(hash)
        }
      },
      Task { [weak self] in
        let failures = NotificationCenter.default.notifications(
          named: AVPlayerItem.failedToPlayToEndTimeNotification, object: item)

        for await _ in failures.map({ _ in }) { self?.fail(hash) }
      },
      Task { [weak self] in
        let ends = NotificationCenter.default.notifications(
          named: AVPlayerItem.didPlayToEndTimeNotification, object: item)

        for await _ in ends.map({ _ in }) { self?.finish(hash) }
      },
    ]
  }

  private func fail(_ hash: String) {
    guard hash == current else { return }

    stop()
    failed.insert(hash)
    current = nil
    player?.replaceCurrentItem(with: nil)
  }

  private func finish(_ hash: String) {
    guard hash == current else { return }

    stop()
    played[hash] = 0
    seek(to: 0)
  }

  private func tell(at time: TimeInterval) {
    if let current, seeks == 0, player?.timeControlStatus == .playing { played[current] = time }
  }

  @concurrent private static func letOthersPlay() async {
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
