import SwiftUI

struct MessageBox<Add: View, Microphone: View, Recording: View>: View {
  let typed: Typed
  let label: String
  let isTyping: FocusState<Bool>.Binding
  let isRecording: Bool
  let canRecord: Bool
  @ViewBuilder let add: (_ size: CGFloat) -> Add
  @ViewBuilder let microphone: (_ size: CGFloat) -> Microphone
  @ViewBuilder let recording: (_ size: CGFloat, _ besideMicrophone: CGFloat) -> Recording

  @Environment(\.dynamicTypeSize) private var textSize
  @ScaledMetric(relativeTo: .body) private var line = 36
  @ScaledMetric(relativeTo: .body) private var betweenLines = 4.5
  @State private var typing = TypingField()
  @State private var finishedWord = false
  @State private var justStopped = false

  var body: some View {
    VStack(spacing: 0) {
      if let link = typed.link { LinkTile(link: link) }
      if !typed.attached.isEmpty {
        Tray(
          files: typed.attached, isShared: typed.isShared, remove: typed.attaching.remove,
          retry: typed.attaching.retry
        )
        .transition(.asymmetric(insertion: .opacity, removal: .identity))
      }
      row
        .overlay(alignment: .bottom) {
          if isRecording { recording(size, besideMicrophone).transition(.opacity) }
        }
        .padding(.space6)
    }
    .animation(.change, value: typed.attached.isEmpty)
    .animation(.change, value: isRecording)
    .animation(.change, value: typed.draft.wrappedValue.isBlank)
    .animation(.change, value: justStopped)
    .task(id: stops) {
      if stops {
        justStopped = true
      } else if justStopped {
        try? await Task.sleep(for: .seconds(1))
        if !Task.isCancelled { justStopped = false }
      }
    }
    .background {
      RoundedRectangle(cornerRadius: .cornerCard)
        .fill(.paper)
        .strokeBorder(.hairline)
        .onTapGesture { if !isRecording { isTyping.wrappedValue = true } }
    }
    .disabled(typed.isClosed)
    .dynamicTypeSize(...DynamicTypeSize.accessibility3)
  }

  private var size: CGFloat { min(line, 44) }

  private var besideMicrophone: CGFloat { size + (hasSend ? size + .space4 : 0) }

  private var hasSend: Bool { !canRecord || stops || justStopped || !typed.isEmpty }

  @ViewBuilder private var row: some View {
    if textSize.isAccessibilitySize {
      VStack(spacing: 0) {
        field.padding(.horizontal, .space8).modifier(Yields(isYielding: isRecording))
        HStack {
          add(size).modifier(Yields(isYielding: isRecording))
          Spacer()
          buttons
        }
      }
    } else {
      HStack(alignment: .bottom, spacing: .space4) {
        HStack(alignment: .bottom, spacing: .space4) {
          add(size)
          field.padding(.leading, typed.isShared ? .space8 : 0)
        }
        .modifier(Yields(isYielding: isRecording))
        buttons
      }
    }
  }

  @ViewBuilder private var buttons: some View {
    if canRecord { microphone(size) }
    if hasSend { send.modifier(Yields(isYielding: isRecording)).transition(.opacity) }
  }

  private var field: some View {
    Group {
      if typed.isClosed {
        Text(label)
          .foregroundStyle(Color.placeholder)
          .frame(maxWidth: .infinity, alignment: .leading)
      } else {
        TextField(
          label, text: isRecording ? .constant(typed.draft.wrappedValue) : typed.draft,
          prompt: Text(label).foregroundStyle(Color.placeholder), axis: .vertical
        )
        .foregroundStyle(.ink)
        .tint(.warm)
        .lineLimit(1...7)
        .focused(isTyping)
        .onReceive(
          NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)
        ) { typing.view = $0.object as? UITextView }
        .onKeyPress(.return, phases: .down) { _ in
          finishedWord = typing.finishWord()
          return finishedWord ? .handled : .ignored
        }
        .onSubmit {
          isTyping.wrappedValue = true
          if !finishedWord && canSend { typed.send() }
          finishedWord = false
        }
        .accessibilityLabel(label)
        .modifier(TakesPaste(typed: typed))
      }
    }
    .font(.lumkinBody)
    .lineSpacing(betweenLines)
    .padding(.vertical, .space6)
    .frame(minHeight: line)
  }

  private var send: some View {
    SendButton(
      stops: stops, size: size, send: typed.send,
      stop: typed.stop
    )
    .disabled(!stops && !canSend)
  }

  private var stops: Bool { !typed.isShared && typed.isWorking && typed.isEmpty }

  private var canSend: Bool {
    !typed.isEmpty && typed.attached.count <= Attachments.most
      && typed.attached.allSatisfy { $0.state == .ready || (typed.isShared && $0.isUploading) }
      && !(typed.isShared && typed.isWorking)
  }
}

extension MessageBox
where Add == EmptyView, Microphone == EmptyView, Recording == EmptyView {
  init(typed: Typed, label: String, isTyping: FocusState<Bool>.Binding) {
    self.init(
      typed: typed, label: label, isTyping: isTyping, isRecording: false, canRecord: false
    ) { _ in
      EmptyView()
    } microphone: { _ in
      EmptyView()
    } recording: { _, _ in
      EmptyView()
    }
  }
}

private struct Yields: ViewModifier {
  let isYielding: Bool

  func body(content: Content) -> some View {
    content
      .opacity(isYielding ? 0 : 1)
      .allowsHitTesting(!isYielding)
      .accessibilityHidden(isYielding)
  }
}

struct SendButton: View {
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
    .accessibilityLabel(stops ? .Words.buttonsStop : .Words.buttonsSend)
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
