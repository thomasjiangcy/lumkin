import SwiftUI

struct ReadingScreen: View {
  let main: Conversation?
  let side: Conversation?
  let opened: String?
  let connection: LiveThreads.Connection
  let lumkin: String
  var nooks: [Nook] = []
  @Bindable var openNooks = OpenNooks()
  var nookPage: (_ id: String, _ inside: String) -> NookPage = { id, _ in
    NookPage(id, at: URL.temporaryDirectory)
  }
  var signingOut = false
  @Binding var signOutFailed: Bool
  let actions: Actions

  struct Actions {
    var open: (String) -> Void = { _ in }
    var close: () -> Void = {}
    var showsBoth: (Bool) -> Void = { _ in }
    var turnOnNotifications: (() -> Void)?
    var signOut: () -> Void = {}
    var forget: () -> Void = {}
  }

  @Environment(\.dynamicTypeSize) private var textSize
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var room = Room()

  var body: some View {
    ZStack(alignment: .leading) {
      NavigationStack(path: $openNooks.places) {
        conversation
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .safeAreaBar(edge: .bottom, spacing: 0) {
            if let writing = main?.writing {
              Dock(
                writing: writing, label: String(words: .Words.threadWrite),
                isOffline: connection == .lost,
                ground: .bg)
            }
          }
          .background { Rectangle().fill(.bg).ignoresSafeArea() }
          .modifier(TakesDrops(writing: main?.writing))
          .scrollEdgeEffectStyle(.soft, for: .vertical)
          .toolbar { bar }
          .toolbarTitleDisplayMode(.inline)
          .navigationDestination(for: NookPlace.self) { place in
            switch place {
            case .list:
              NooksScreen(nooks: nooks)
            case .nook(let id, let name, let inside):
              NookScreen(
                name: nooks.first { $0.id == id }?.name ?? name, page: nookPage(id, inside))
            }
          }
      }
      .frame(width: isBeside ? room.divider : nil)
      .transaction(value: isBeside) { $0.animation = nil }
      .keyframeAnimator(initialValue: 0, trigger: isBeside) { conversation, shift in
        conversation.offset(x: shift)
      } keyframes: { _ in
        MoveKeyframe(still ? 0 : (room.size - room.divider) / (isBeside ? 2 : -2))
        LinearKeyframe(0, duration: isBeside ? .arrive : .change, timingCurve: .ease)
      }
      if isBeside {
        thread
          .overlay(alignment: .leading) {
            Rectangle().fill(.line).frame(width: 1).ignoresSafeArea()
          }
          .padding(.leading, room.divider)
          .transition(still ? .opacity : .move(edge: .trailing))
      }
    }
    .background { Rectangle().fill(.bg).ignoresSafeArea() }
    .onGeometryChange(for: Room.self, of: Room.init) { room = $0 }
    .onChange(of: isBeside) { actions.showsBoth(isBeside) }
    .tint(.ink)
    .environment(openNooks)
    .alert(.Words.accountNotSignedOut, isPresented: $signOutFailed) {
      Button(.Words.accountSignOutHere, role: .destructive, action: actions.forget)
      Button(.Words.buttonsCancel, role: .cancel) {}
    }
    .sheet(isPresented: isOver) { thread.tint(.ink).presentationBackground(.recessed) }
  }

  private var unreachable: some View {
    TitledPage(title: String(words: .Words.threadUnreachable), words: lumkin, problem: nil) {}
  }

  private var isWide: Bool { room.width >= 760 && !textSize.isAccessibilitySize }

  private var isBeside: Bool { isWide && opened != nil }

  private var isOver: Binding<Bool> {
    Binding {
      room.width > 0 && !isWide && opened != nil
    } set: { shown in
      if !shown && !isWide { actions.close() }
    }
  }

  @ViewBuilder private var conversation: some View {
    if let main {
      if main.items.isEmpty {
        TitledPage(
          title: main.writing?.isClosed == true
            ? String(words: .Words.helloTitle) : Clock().greeting,
          words: String(
            words: main.writing?.isClosed == true
              ? .Words.helloConnect : .Words.helloAsk), problem: nil
        ) {}
        .modifier(ClosesKeyboard())
      } else {
        ConversationScreen(
          conversation: main, opened: isWide ? opened : nil,
          openThread: { event in withAnimation(.arrive) { actions.open(event) } })
      }
    } else if connection == .lost {
      unreachable
    } else {
      Loading()
    }
  }

  private var thread: some View {
    NavigationStack {
      Group {
        if let side {
          ConversationScreen(conversation: side).id(opened)
        } else if connection == .lost {
          unreachable
        } else {
          Loading()
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .safeAreaBar(edge: .bottom, spacing: 0) {
        if let writing = side?.writing {
          Dock(
            writing: isBeside ? writing.withoutBroken : writing,
            label: String(words: .Words.threadReply),
            isOffline: connection == .lost,
            ground: .recessed
          )
          .id(opened)
        }
      }
      .background { Rectangle().fill(.recessed).ignoresSafeArea() }
      .modifier(TakesDrops(writing: side?.writing))
      .scrollEdgeEffectHidden(for: .top)
      .safeAreaInset(edge: .top, spacing: 0) {
        Rectangle().fill(.line).frame(height: 1).background(.recessed)
      }
      .toolbarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .principal) {
          Text(.Words.threadTitle)
            .font(.lumkinLabel)
            .fontWeight(.semibold)
            .foregroundStyle(.ink)
            .accessibilityAddTraits(.isHeader)
        }
        ToolbarItem(placement: .cancellationAction) {
          Button(role: .close) { withAnimation(.change) { actions.close() } }
        }
      }
    }
  }

  @ToolbarContentBuilder private var bar: some ToolbarContent {
    if !nooks.isEmpty {
      ToolbarItem(placement: .topBarLeading) {
        Button {
          openNooks.open(.list)
        } label: {
          Icon(image: .armchair, size: 22)
        }
        .accessibilityLabel(.Words.nooksTitle)
      }
    }
    ToolbarItem(placement: .primaryAction) {
      Menu(.Words.accountTitle, systemImage: "person.crop.circle") {
        Section(lumkin) {
          if let turnOn = actions.turnOnNotifications {
            Button(.Words.notificationsTurnOn, action: turnOn)
          }
          Button(
            signingOut ? .Words.accountSigningOut : .Words.buttonsSignOut, role: .destructive,
            action: actions.signOut
          )
          .disabled(signingOut)
        }
      }
    }
  }
}

private struct Loading: View {
  @State private var isSlow = false

  var body: some View {
    Text(.Words.threadLoading)
      .font(.lumkinSmall)
      .foregroundStyle(.ink2)
      .opacity(isSlow ? 1 : 0)
      .task {
        try? await Task.sleep(for: .seconds(TimeInterval.wait))
        withAnimation(.arrive) { isSlow = true }
      }
  }
}

private nonisolated struct Room: Equatable {
  var width: CGFloat = 0
  var size: CGFloat = 0
  var divider: CGFloat = 0

  init() {}

  init(_ geometry: GeometryProxy) {
    let sides = geometry.safeAreaInsets

    size = geometry.size.width
    width = size + sides.leading + sides.trailing
    divider =
      Self.fold(in: geometry)
      ?? width - max(min(width * 0.36, 448), width < 1000 ? width / 2 : 0) - sides.leading
  }

  private static func fold(in geometry: GeometryProxy) -> CGFloat? {
    guard #available(iOS 27.1, *) else { return nil }

    return geometry.reservedRegions(kind: .division, options: .includeInactive)
      .first { $0.frame.height > $0.frame.width }?
      .frame.midX
  }
}
