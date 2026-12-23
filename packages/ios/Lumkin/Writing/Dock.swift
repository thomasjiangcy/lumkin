import SwiftUI

struct Writing {
  let draft: Binding<String>
  var problem: String?
  var isClosed = false
  var isWorking = false
  var startsTyping = false
  var send: () -> Void = {}
  var stop: () -> Void = {}
}

struct Dock: View {
  let writing: Writing
  let label: String
  let isOffline: Bool
  let ground: Color

  @FocusState private var isTyping: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: .space8) {
      if isOffline {
        Text("Reconnecting")
          .font(.lumkinNote)
          .foregroundStyle(.ink2)
          .frame(maxWidth: .infinity)
          .transition(.opacity)
      }
      if let problem = writing.problem {
        Text(problem)
          .font(.lumkinSmall)
          .foregroundStyle(.danger)
          .padding(.horizontal, .space4)
          .transition(.opacity)
      }
      MessageBox(
        writing: writing, label: writing.isClosed ? "Connect a provider to start" : label,
        isTyping: $isTyping)
    }
    .animation(.change, value: isOffline)
    .animation(.change, value: writing.problem)
    .frame(maxWidth: 620)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, .space20)
    .padding(.top, .space8)
    .padding(.bottom, .space12)
    .background {
      Rectangle().fill(ground).ignoresSafeArea().padding(.top, hasNote ? 0 : .space32)
    }
    .onAppear { if writing.startsTyping { isTyping = true } }
    .onChange(of: writing.problem) { _, problem in if let problem { announce(problem) } }
  }

  private var hasNote: Bool { isOffline || writing.problem != nil }
}

private struct MessageBox: View {
  let writing: Writing
  let label: String
  let isTyping: FocusState<Bool>.Binding

  @ScaledMetric(relativeTo: .body) private var line = 36
  @State private var finishedWord = false

  var body: some View {
    HStack(alignment: .bottom, spacing: .space8) {
      Group {
        if writing.isClosed {
          Text(label)
            .foregroundStyle(Color.placeholder)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
          TextField(
            label, text: writing.draft,
            prompt: Text(label).foregroundStyle(Color.placeholder), axis: .vertical
          )
          .foregroundStyle(.ink)
          .tint(.warm)
          .lineLimit(1...7)
          .focused(isTyping)
          .onKeyPress(.return, phases: .down) { _ in
            finishedWord = UIApplication.shared.finishWord()
            return finishedWord ? .handled : .ignored
          }
          .onSubmit {
            isTyping.wrappedValue = true
            if !finishedWord && !isBlank { writing.send() }
            finishedWord = false
          }
          .accessibilityLabel(label)
        }
      }
      .font(.lumkinBody)
      .lineHeight(.multiple(factor: .leadingMessage))
      .padding(.vertical, .space6)
      .frame(minHeight: line)
      SendButton(
        stops: writing.isWorking && isBlank, size: min(line, 44), send: writing.send,
        stop: writing.stop
      )
      .disabled(isBlank && !writing.isWorking)
    }
    .padding(.leading, .space12)
    .padding([.vertical, .trailing], .space6)
    .background {
      RoundedRectangle(cornerRadius: .cornerCard)
        .fill(
          .surface
            .shadow(.inner(color: .edgeLight, radius: 0, y: 1))
            .shadow(.drop(color: .edgeDark, radius: 0, y: 1))
            .shadow(.drop(color: .lift, radius: 2.5, y: 2))
        )
        .strokeBorder(.hairline)
        .onTapGesture { isTyping.wrappedValue = true }
    }
    .disabled(writing.isClosed)
    .dynamicTypeSize(...DynamicTypeSize.accessibility3)
  }

  private var isBlank: Bool { writing.draft.wrappedValue.isBlank }
}

private struct SendButton: View {
  let stops: Bool
  let size: CGFloat
  let send: () -> Void
  let stop: () -> Void

  var body: some View {
    Button(action: stops ? stop : send) {
      ZStack {
        Icon(image: .arrowUp, size: 18)
          .opacity(stops ? 0 : 1)
          .scaleEffect(stops ? 0.6 : 1)
        Icon(image: .square, size: 14)
          .opacity(stops ? 1 : 0)
          .scaleEffect(stops ? 1 : 0.6)
      }
      .animation(.change, value: stops)
    }
    .buttonStyle(SquareButton(size: size))
    .accessibilityLabel(stops ? "Stop" : "Send")
  }
}

private struct SquareButton: ButtonStyle {
  let size: CGFloat

  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(.onAccent)
      .frame(width: size, height: size)
      .background {
        RoundedRectangle(cornerRadius: .cornerControl)
          .fill(
            .accent
              .shadow(.inner(color: .accentEdgeLight, radius: 0, y: 1))
              .shadow(.drop(color: .accentEdgeDark, radius: 0, y: 1)))
      }
      .contentShape(.rect.inset(by: -.space6))
      .opacity(isEnabled ? 1 : 0.4)
      .offset(y: configuration.isPressed ? 1 : 0)
      .animation(.press, value: configuration.isPressed)
      .animation(.change, value: isEnabled)
  }
}
