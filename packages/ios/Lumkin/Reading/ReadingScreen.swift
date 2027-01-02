import SwiftUI

struct ReadingScreen: View {
  let main: Conversation?
  let side: Conversation?
  let opened: String?
  let connection: LiveLumkin.Connection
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
                writing: writing,
                label: String(words: .Words.threadWrite(name: KeptAppearance.name)),
                isOffline: connection == .lost,
                ground: .bg)
            }
          }
          .background { Rectangle().fill(.bg).ignoresSafeArea() }
          .modifier(TakesDrops(typed: main?.writing?.typed))
          .scrollEdgeEffectStyle(.soft, for: .top)
          .scrollEdgeEffectHidden(for: .bottom)
          .toolbar { bar }
          .toolbarTitleDisplayMode(.inline)
          .navigationDestination(for: NookPlace.self) { place in
            switch place {
            case .list:
              NooksScreen(nooks: nooks)
            case .nook(let id, let name, let inside):
              let nook = nooks.first { $0.id == id }

              NookScreen(
                name: nook?.name ?? name, scene: nook?.scene, page: nookPage(id, inside))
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
              ? .Words.helloConnect : .Words.helloAsk), problem: nil,
          showsFlame: false
        ) {}
        .modifier(ClosesKeyboard())
      } else {
        ConversationScreen(
          conversation: main, opened: isWide ? opened : nil,
          openThread: { event in withAnimation(.arrive) { actions.open(event) } })
      }
    } else if connection == .lost {
      Unreachable(lumkin: lumkin)
    } else {
      Loading()
    }
  }

  private var thread: some View {
    SideThread(
      side: side, opened: opened, isLost: connection == .lost, isBeside: isBeside, lumkin: lumkin,
      close: actions.close)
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
    ToolbarItem(placement: .principal) {
      Avatar(
        working: main?.writing?.isWorking == true,
        typed: main?.writing?.draft.wrappedValue ?? "")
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

private struct SideThread: View {
  let side: Conversation?
  let opened: String?
  let isLost: Bool
  let isBeside: Bool
  let lumkin: String
  let close: () -> Void

  var body: some View {
    NavigationStack {
      Group {
        if let side {
          ConversationScreen(conversation: side).id(opened)
        } else if isLost {
          Unreachable(lumkin: lumkin)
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
            isOffline: isLost,
            ground: .recessed
          )
          .id(opened)
        }
      }
      .background { Rectangle().fill(.recessed).ignoresSafeArea() }
      .modifier(TakesDrops(typed: side?.writing?.typed))
      .scrollEdgeEffectHidden()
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
          Button(role: .close) { withAnimation(.change) { close() } }
        }
      }
    }
  }
}

private struct Unreachable: View {
  let lumkin: String

  var body: some View {
    TitledPage(
      title: String(words: .Words.threadUnreachable), words: lumkin, problem: nil, showsFlame: false
    ) {}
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
