import SwiftUI

struct RecordingPlace: View {
  let recorder: Recorder?
  let talking: Talking
  let ground: Color

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    Color.clear
      .frame(height: 0)
      .overlay(alignment: .bottom) {
        if isShown, let recorder {
          RecordingBubble(recorder: recorder, talking: talking, ground: ground)
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self, of: \.size.height) { talking.bubbleHeight = $0 }
            .padding(.bottom, .space32)
            .transition(Leaves(talking: talking, still: still))
        }
      }
      .animation(isShown ? .arrive : .change, value: isShown)
      .allowsHitTesting(false)
  }

  private var isShown: Bool { talking.shows(recorder) }
}

struct MakesRoom: ViewModifier {
  let talking: Talking?
  let recorder: Recorder?

  @Environment(\.accessibilityReduceMotion) private var still
  @State private var lift: CGFloat = 0

  func body(content: Content) -> some View {
    content
      .offset(y: -lift)
      .onChange(of: room, initial: true) {
        withAnimation(still ? nil : room > 0 || talking?.phase == .letGo ? .arrive : .change) {
          lift = room
        }
      }
  }

  private var room: CGFloat {
    guard let talking, talking.shows(recorder), talking.bubbleHeight > 0 else { return 0 }

    return talking.bubbleHeight + .space16
  }
}

private struct Leaves: Transition {
  let talking: Talking
  let still: Bool

  func body(content: Content, phase: TransitionPhase) -> some View {
    content
      .opacity(phase.isIdentity ? 1 : 0)
      .offset(y: still || phase.isIdentity ? 0 : phase == .willAppear ? 10 : fall)
  }

  private var fall: CGFloat { talking.up > 0 ? .space64 : 0 }
}

private struct RecordingBubble: View {
  let recorder: Recorder
  let talking: Talking
  let ground: Color

  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.colorScheme) private var look
  @State private var showsHint = false

  var body: some View {
    VStack(alignment: .trailing, spacing: .space8) {
      SlideUpHint(talking: talking, ground: ground)
        .opacity(showsHint && talking.phase == .holding ? 1 : 0)
      HStack(spacing: .space12) {
        if still {
          Text(.Words.filesRecording)
        } else {
          SoundBars(recorder: recorder, color: look == .dark ? .onAccent : .warm, widest: 120)
            .frame(height: 24)
        }
        Text(SentFile.length(Int(recorder.length))).monospacedDigit().opacity(0.85)
      }
      .font(.lumkinNote)
      .foregroundStyle(.onAccent)
      .frame(minHeight: 44)
      .padding(.horizontal, .space12)
      .padding(.vertical, .space8)
      .background { shape.yourPaper }
      .rotationEffect(.degrees(still ? 0 : -5 * talking.cancelling), anchor: .bottomTrailing)
      .offset(x: still ? 0 : -talking.left)
      .opacity(1 - 0.55 * talking.cancelling)
    }
    .offset(y: still ? 0 : -0.25 * talking.up)
    .frame(maxWidth: .infinity, alignment: .trailing)
    .accessibilityElement(children: .combine)
    .animation(.change, value: showsHint)
    .task {
      try? await Task.sleep(for: .seconds(.change))
      showsHint = true
    }
  }

  private var shape: UnevenRoundedRectangle {
    UnevenRoundedRectangle(
      topLeadingRadius: .cornerBubble, bottomLeadingRadius: .cornerBubble,
      bottomTrailingRadius: .cornerSmall, topTrailingRadius: .cornerBubble)
  }
}
