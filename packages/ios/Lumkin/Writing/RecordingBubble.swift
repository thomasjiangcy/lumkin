import SwiftUI

struct RecordingPlace: View {
  let recorder: Recorder?
  let talking: Talking

  @Environment(\.accessibilityReduceMotion) private var still
  @State private var height: CGFloat = 0

  var body: some View {
    Color.clear
      .modifier(Room(height: isShown ? height : 0))
      .animation(isShown || still || isSent ? nil : .change, value: isShown)
      .overlay(alignment: .bottom) {
        if isShown, let recorder {
          RecordingBubble(levels: recorder.levels, length: recorder.length, talking: talking)
            .padding(.top, .space12)
            .padding(.bottom, .space32)
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self, of: \.size.height) { height = $0 }
            .transition(Leaves(talking: talking, still: still))
        }
      }
      .animation(isShown || isSent ? .arrive : .change, value: isShown)
  }

  private var isShown: Bool { talking.shows(recorder) }

  private var isSent: Bool { talking.phase == .letGo }
}

private struct Room: ViewModifier, Animatable {
  var height: CGFloat

  var animatableData: CGFloat {
    get { height }
    set { height = newValue }
  }

  func body(content: Content) -> some View { content.frame(height: height) }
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
  let levels: [Double]
  let length: TimeInterval
  let talking: Talking

  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.colorScheme) private var look
  @State private var showsHint = false

  private let most = 18

  var body: some View {
    VStack(alignment: .trailing, spacing: .space8) {
      Text(.Words.filesSlideUp)
        .font(.lumkinSmall)
        .foregroundStyle(talking.up > 0 ? .ink : .ink2)
        .opacity(showsHint && talking.phase == .holding ? 1 - min(talking.cancelling * 2, 1) : 0)
      HStack(spacing: .space12) {
        if still {
          Text(.Words.filesRecording)
        } else if bars > 0 {
          Levels(levels: levels, color: look == .dark ? .onAccent : .warm)
            .frame(width: CGFloat(bars) * Levels.step, height: 24)
        }
        Text(SentFile.length(Int(length))).monospacedDigit().opacity(0.85)
      }
      .font(.lumkinNote)
      .foregroundStyle(.onAccent)
      .frame(minHeight: 44)
      .padding(.horizontal, .space12)
      .padding(.vertical, .space8)
      .background { shape.yourPaper }
      .animation(still ? nil : .press, value: bars)
      .rotationEffect(.degrees(still ? 0 : -5 * talking.cancelling), anchor: .bottomTrailing)
      .offset(x: still ? 0 : -talking.left)
      .opacity(1 - 0.55 * talking.cancelling)
    }
    .offset(y: still ? 0 : -0.25 * talking.up)
    .frame(maxWidth: .infinity, alignment: .trailing)
    .accessibilityElement(children: .combine)
    .animation(.change, value: showsHint)
    .task {
      try? await Task.sleep(for: .milliseconds(150))
      showsHint = true
    }
  }

  private var bars: Int { min(levels.count, most) }

  private var shape: UnevenRoundedRectangle {
    UnevenRoundedRectangle(
      topLeadingRadius: .cornerBubble, bottomLeadingRadius: .cornerBubble,
      bottomTrailingRadius: .cornerSmall, topTrailingRadius: .cornerBubble)
  }
}

struct SlideHint: View {
  let talking: Talking

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    Text(.Words.filesSlideLeft)
      .font(.lumkinSmall)
      .foregroundStyle(talking.cancelling > 0.8 ? .danger : talking.left > 0 ? .ink : .ink2)
      .opacity(1 - min(talking.freeing * 2, 1))
      .offset(x: still ? 0 : -4 * talking.cancelling)
      .animation(.press, value: talking.cancelling > 0.8)
      .transition(.opacity)
  }
}
