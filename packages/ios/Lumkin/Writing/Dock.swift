import SwiftUI

struct Dock: View {
  let writing: Writing
  let label: String
  let isOffline: Bool
  let ground: Color

  @Environment(\.accessibilityReduceMotion) private var still
  @FocusState private var isTyping: Bool
  @Environment(\.openURL) private var openURL
  @State private var opened: CardPage?
  @State private var live: LivePage?
  @State private var liveNext: LivePage?
  @State private var asked: Question?
  @State private var before = 0
  @State private var reached: Goal?

  private enum Question: Identifiable {
    case signIn(NewSignIn), release(ReleaseNotice)

    var id: String {
      switch self {
      case .signIn(let signIn): signIn.id
      case .release: ReleaseNotice.card
      }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: .space8) {
      if isOffline {
        status(Text(.Words.threadReconnecting))
      } else if let updated = writing.updatedTo {
        status(
          HStack(spacing: .space4) {
            Icon(image: .check, size: 14).foregroundStyle(.warm)
            Text(.Words.releaseUpdated(version: ReleaseNotice.short(updated)))
          })
      }
      if let problem = writing.problem {
        Text(problem)
          .font(.lumkinSmall)
          .foregroundStyle(.danger)
          .padding(.horizontal, .space4)
          .transition(.opacity)
      }
      if !writing.waiting.isEmpty {
        PinnedCards(cards: writing.waiting, open: open).transition(.rise(still: still))
      }
      if let offer = writing.offer {
        NotificationsOffer(offer: offer).transition(.rise(still: still))
      }
      MessageBox(
        typed: writing.typed,
        label: writing.isClosed ? String(words: .Words.threadConnectToStart) : label,
        isTyping: $isTyping,
        isRecording: writing.isRecording && !isSendingBubble, canRecord: writing.canRecord
      ) { size in
        if writing.isChecking {
          DiscardButton(size: size) { writing.draft.wrappedValue = "" }
        } else {
          AddButton(
            size: size, room: max(Attachments.most - writing.attached.count, 1),
            attaching: writing.attaching)
        }
      } microphone: { size in
        MicrophoneButton(size: size, writing: writing)
      } recording: { size, besideMicrophone in
        if let recorder = writing.recorder {
          RecordingRow(
            recorder: recorder, talking: talking, size: size,
            besideMicrophone: besideMicrophone, cancel: writing.cancelRecording,
            play: writing.playRecording, stop: writing.stopRecording
          ) {
            SendButton(stops: false, size: size, send: writing.sendRecording, stop: {})
              .disabled(!writing.canSendRecording)
          }
        }
      }
    }
    .overlay(alignment: .top) {
      RecordingPlace(recorder: writing.recorder, talking: talking, ground: ground)
    }
    .animation(.change, value: talking.phase)
    .animation(.change, value: isOffline)
    .animation(.change, value: writing.updatedTo)
    .animation(.change, value: writing.isChecking)
    .onChange(of: writing.isChecking) {
      if writing.isChecking { announce(writing.draft.wrappedValue) }
    }
    .animation(.change, value: writing.problem)
    .animation(making, value: writing.waiting)
    .sensoryFeedback(trigger: talking.phase) { _, now in
      switch now {
      case .holding, .cancelled: .impact
      case .handsFree where talking.up > 0: .impact
      default: nil
      }
    }
    .animation(
      still ? nil : writing.offer == nil ? .change : .arrive, value: writing.offer == nil
    )
    .frame(maxWidth: 620)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, .space20)
    .padding(.top, .space8)
    .padding(.bottom, .space12)
    .background {
      Rectangle().fill(ground).ignoresSafeArea().padding(.top, hasNote ? 0 : .space32)
    }
    .gesture(
      DragGesture().onChanged { drag in
        if drag.translation.height > max(.space24, abs(drag.translation.width)) { isTyping = false }
      }, isEnabled: isTyping
    )
    .onAppear { if writing.startsTyping { isTyping = true } }
    .onChange(of: writing.edited) { _, edited in if edited != nil { isTyping = true } }
    .onChange(of: writing.problem) { _, problem in if let problem { announce(problem) } }
    .sheet(item: $opened) {
      live = liveNext
      liveNext = nil
    } content: {
      CardSheet(page: $0)
    }
    .fullScreenCover(item: $live) { LiveSheet(page: $0) }
    .onChange(of: opened?.link) {
      guard let next = opened?.live else { return }
      liveNext = next
      opened = nil
    }
    .sheet(item: $asked) { question in
      switch question {
      case .signIn(let signIn): NewSignInSheet(signIn: signIn, answer: writing.answer)
      case .release(let release): ReleaseSheet(release: release, answer: writing.answerRelease)
      }
    }
    .onChange(of: writing.release) { _, release in
      if case .release(let shown) = asked, shown != release { asked = nil }
    }
    .onChange(
      of: opened != nil || live != nil || asked != nil || writing.isClosed
    ) { _, isCovered in
      if isCovered { Recorder.holdCurrent() }
    }
    .onChange(of: opened?.isDone) { _, isDone in if isDone == true { opened = nil } }
    .onChange(of: writing.waiting, initial: true) { _, waiting in
      before = waiting.count
      let left = Set(waiting.map(\.id))
      if let opened, !left.contains(opened.id), !opened.staysUntilDone { self.opened = nil }
      if let id = asked?.id, !left.contains(id) { asked = nil }
      reachGoal()
    }
    .onChange(of: writing.goal) {
      guard writing.goal != nil else { return }

      opened = nil
      asked = nil
      reachGoal()
    }
  }

  private func reachGoal() {
    guard let goal = writing.goal, goal != reached,
      let signIn = writing.newSignIns.first(where: { $0.id == goal.id })
    else { return }

    reached = goal
    asked = .signIn(signIn)
  }

  private func open(_ card: OpenCard) {
    if let signIn = writing.newSignIns.first(where: { $0.id == card.id }) {
      asked = .signIn(signIn)
      return
    }
    if let release = writing.release, card.id == ReleaseNotice.card {
      asked = .release(release)
      return
    }
    let page = writing.page(card)

    if card.needsPasskey { openURL(page.address) } else { opened = page }
  }

  private func status(_ words: some View) -> some View {
    words
      .font(.lumkinNote)
      .foregroundStyle(.ink2)
      .frame(maxWidth: .infinity)
      .transition(.opacity)
  }

  private var talking: Talking { writing.talking }

  private var isSendingBubble: Bool { talking.phase == .letGo && talking.shows(writing.recorder) }

  private var making: Animation? {
    if still { nil } else if writing.waiting.count < before { .change } else { .arrive }
  }

  private var hasNote: Bool {
    isOffline || writing.updatedTo != nil || writing.problem != nil || !writing.waiting.isEmpty
      || writing.offer != nil
  }
}

private struct DiscardButton: View {
  let size: CGFloat
  let discard: () -> Void

  var body: some View {
    Button(action: discard) {
      Icon(image: .X, size: 18)
        .foregroundStyle(.ink2)
        .frame(width: size, height: size)
        .contentShape(.rect.inset(by: -.space6))
    }
    .buttonStyle(.quietPress)
    .accessibilityLabel(.Words.buttonsDiscard)
  }
}
