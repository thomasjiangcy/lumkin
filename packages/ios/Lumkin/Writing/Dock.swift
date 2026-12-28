import SwiftUI

struct Writing {
  let draft: Binding<String>
  var problem: String?
  var isClosed = false
  var isWorking = false
  var startsTyping = false
  var send: () -> Void = {}
  var stop: () -> Void = {}
  var attached: [Attached] = []
  var attaching = Attaching()
  var broken: [OpenCard] = []
  var cards: [OpenCard] = []
  var page: (OpenCard) -> CardPage = { CardPage($0, at: URL(filePath: "/")) }
  var newSignIns: [NewSignIn] = []
  var goal: Goal?
  var offer: Offer?
  var answer: (NewSignIn, NewSignIn.Answer) async throws -> Void = { _, _ in }

  var waiting: [OpenCard] { newSignIns.map(\.card) + broken + cards }

  var withoutBroken: Writing {
    var writing = self
    writing.broken = []
    return writing
  }
}

struct Attaching {
  var add: ([PickedFile]) -> Void = { _ in }
  var remove: (Attached.ID) -> Void = { _ in }
  var retry: (Attached.ID) -> Void = { _ in }
  var say: (String) -> Void = { _ in }
}

struct Dock: View {
  let writing: Writing
  let label: String
  let isOffline: Bool
  let ground: Color

  @Environment(\.accessibilityReduceMotion) private var still
  @FocusState private var isTyping: Bool
  @Environment(\.openURL) private var openURL
  @State private var opened: CardPage?
  @State private var asked: NewSignIn?
  @State private var before = 0
  @State private var reached: Goal?

  var body: some View {
    VStack(alignment: .leading, spacing: .space8) {
      if isOffline {
        Text(.Words.threadReconnecting)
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
      if !writing.waiting.isEmpty {
        PinnedCards(cards: writing.waiting, open: open).transition(.rise(still: still))
      }
      if let offer = writing.offer {
        NotificationsOffer(offer: offer).transition(.rise(still: still))
      }
      MessageBox(
        writing: writing,
        label: writing.isClosed ? String(words: .Words.threadConnectToStart) : label,
        isTyping: $isTyping)
    }
    .animation(.change, value: isOffline)
    .animation(.change, value: writing.problem)
    .animation(making, value: writing.waiting)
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
    .onChange(of: writing.problem) { _, problem in if let problem { announce(problem) } }
    .sheet(item: $opened) { CardSheet(page: $0) }
    .sheet(item: $asked) { NewSignInSheet(signIn: $0, answer: writing.answer) }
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
    asked = signIn
  }

  private func open(_ card: OpenCard) {
    if let signIn = writing.newSignIns.first(where: { $0.id == card.id }) {
      asked = signIn
      return
    }
    let page = writing.page(card)

    if card.needsPasskey { openURL(page.address) } else { opened = page }
  }

  private var making: Animation? {
    if still { nil } else if writing.waiting.count < before { .change } else { .arrive }
  }

  private var hasNote: Bool {
    isOffline || writing.problem != nil || !writing.waiting.isEmpty || writing.offer != nil
  }
}

private struct MessageBox: View {
  let writing: Writing
  let label: String
  let isTyping: FocusState<Bool>.Binding

  @Environment(\.dynamicTypeSize) private var textSize
  @ScaledMetric(relativeTo: .body) private var line = 36
  @ScaledMetric(relativeTo: .body) private var betweenLines = 4.5
  @State private var finishedWord = false

  var body: some View {
    VStack(spacing: 0) {
      if !writing.attached.isEmpty {
        Tray(
          files: writing.attached, remove: writing.attaching.remove,
          retry: writing.attaching.retry
        )
        .transition(.asymmetric(insertion: .opacity, removal: .identity))
      }
      if textSize.isAccessibilitySize {
        VStack(spacing: 0) {
          field.padding(.horizontal, .space8)
          HStack {
            add
            Spacer()
            send
          }
        }
        .padding(.space6)
      } else {
        HStack(alignment: .bottom, spacing: .space4) {
          add
          field
          send
        }
        .padding(.space6)
      }
    }
    .animation(.change, value: writing.attached.isEmpty)
    .background {
      RoundedRectangle(cornerRadius: .cornerCard)
        .fill(.paper)
        .strokeBorder(.hairline)
        .onTapGesture { isTyping.wrappedValue = true }
    }
    .disabled(writing.isClosed)
    .dynamicTypeSize(...DynamicTypeSize.accessibility3)
  }

  private var add: some View {
    AddButton(
      size: min(line, 44), room: max(Attachments.most - writing.attached.count, 1),
      attaching: writing.attaching)
  }

  private var field: some View {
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
          if !finishedWord && canSend { writing.send() }
          finishedWord = false
        }
        .accessibilityLabel(label)
        .modifier(TakesPaste(writing: writing))
      }
    }
    .font(.lumkinBody)
    .lineSpacing(betweenLines)
    .padding(.vertical, .space6)
    .frame(minHeight: line)
  }

  private var send: some View {
    SendButton(
      stops: stops, size: min(line, 44), send: writing.send,
      stop: writing.stop
    )
    .disabled(!stops && !canSend)
  }

  private var isEmpty: Bool { writing.draft.wrappedValue.isBlank && writing.attached.isEmpty }

  private var stops: Bool { writing.isWorking && isEmpty }

  private var canSend: Bool {
    !isEmpty && writing.attached.count <= Attachments.most
      && writing.attached.allSatisfy { $0.state == .ready }
  }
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
