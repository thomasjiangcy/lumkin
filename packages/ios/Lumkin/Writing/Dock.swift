import SwiftUI

struct Dock: View {
  let writing: Writing
  let label: String
  let isOffline: Bool
  let ground: Color

  @Environment(\.accessibilityReduceMotion) private var still
  @FocusState private var isTyping: Bool
  @Environment(\.openURL) private var openURL
  @State private var takesPhoto = false
  @State private var own = ShownCards()

  var body: some View {
    VStack(alignment: .leading, spacing: .space8) {
      DockNotes(writing: writing, isOffline: isOffline)
      if !writing.waiting.isEmpty {
        PinnedCards(cards: writing.waiting) {
          cards.open($0, in: writing, openURL: openURL)
        }
        .transition(.rise(still: still))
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
            attaching: writing.attaching
          ) {
            CameraButton(isShown: $takesPhoto, attaching: writing.attaching)
          }
          .modifier(TakesPhotos(isShown: $takesPhoto, attaching: writing.attaching))
        }
      } microphone: { size in
        MicrophoneButton(size: size, writing: writing)
      } recording: { size, besideMicrophone in
        if let recorder = writing.recorder {
          RecordingRow(
            recorder: recorder, isDown: talking.isDown, size: size, cancel: writing.cancelRecording,
            play: writing.playRecording, stop: writing.stopRecording
          ) {
            SendButton(stops: false, size: size, send: writing.sendRecording, stop: {})
              .disabled(!writing.canSendRecording)
          } hint: {
            HStack(spacing: 0) {
              if talking.phase == .holding {
                SlideLeftHint(talking: talking).padding(.leading, .space8)
              }
              Spacer(minLength: .space8)
              Color.clear.frame(width: besideMicrophone, height: size)
            }
            .allowsHitTesting(false)
          }
          .animation(.change, value: talking.phase)
        }
      }
    }
    .overlay(alignment: .top) {
      RecordingPlace(recorder: writing.recorder, talking: talking, ground: ground)
    }
    .animation(.change, value: talking.phase)
    .animation(.change, value: writing.isChecking)
    .onChange(of: writing.isChecking) {
      if writing.isChecking { announce(writing.draft.wrappedValue) }
    }
    .modifier(ShowsCards(writing: writing, cards: cards))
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
    .modifier(
      DockGround(writing: writing, isOffline: isOffline, color: ground, hasNote: hasNote)
    )
    .gesture(
      DragGesture().onChanged { drag in
        if drag.translation.height > max(.space24, abs(drag.translation.width)) { isTyping = false }
      }, isEnabled: isTyping
    )
    .onAppear { if writing.startsTyping { isTyping = true } }
    .onChange(of: writing.edited) { _, edited in if edited != nil { isTyping = true } }
  }

  private var cards: ShownCards { writing.shown ?? own }

  private var talking: Talking { writing.talking }

  private var isSendingBubble: Bool { talking.phase == .letGo && talking.shows(writing.recorder) }

  private var hasNote: Bool {
    isOffline || writing.updatedTo != nil || writing.problem != nil || !writing.waiting.isEmpty
      || writing.offer != nil
  }
}
