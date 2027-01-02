import SwiftUI

struct ReadingWindow: View {
  let main: Conversation?
  let side: Conversation?
  let opened: String?
  let connection: LiveLumkin.Connection
  let lumkin: String
  var nooks: [Nook] = []
  var usesSide = false
  var showsNooks: Binding<Bool> = .constant(false)
  var update: (() -> Void)?
  var openNook: (NookPlace) -> Void = { _ in }
  let open: (String) -> Void
  let close: () -> Void

  @Environment(FileShelf.self) private var shelf
  @State private var height: CGFloat = 0

  var body: some View {
    conversation
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .safeAreaBar(edge: .bottom, spacing: 0) {
        if let writing = main?.writing {
          Dock(
            writing: writing, label: String(words: .Words.threadWrite(name: KeptAppearance.name)),
            isOffline: connection == .lost, ground: .bg, isBesideAThread: opened != nil
          )
          .environment(\.closesCardsWithEscape, !(usesSide && hasOpenCard(side)))
        }
      }
      .modifier(MovesWithCards(cards: main?.writing?.shown))
      .frame(minWidth: 480, minHeight: 440)
      .modifier(TakesDrops(typed: main?.writing?.typed, taken: NSPasteboard.dropped))
      .modifier(FadesUnderBar(ground: .bg))
      .toolbar(removing: .title)
      .toolbar {
        KeepsBar()
        ToolbarSpacer(.flexible)
        ToolbarItem(placement: .principal) {
          Avatar(
            working: main?.writing?.isWorking == true, size: 44,
            typed: main?.writing?.draft.wrappedValue ?? ""
          )
          .environment(shelf)
        }
        .sharedBackgroundVisibility(.hidden)
        if let update {
          ToolbarItem(placement: .primaryAction) { Button(.Words.releaseUpdate, action: update) }
        }
        if !nooks.isEmpty || showsNooks.wrappedValue {
          ToolbarItem(placement: .primaryAction) {
            NooksButton(nooks: nooks, isOpen: showsNooks, open: openNook)
          }
        }
      }
      .inspector(isPresented: isBeside) {
        SideThread(
          side: side, opened: opened, isLost: connection == .lost, lumkin: lumkin, close: close
        )
        .environment(\.closesCardsWithEscape, usesSide || !hasOpenCard(main))
        .inspectorColumnWidth(min: 360, ideal: 420, max: 560)
      }
      .tint(.ink)
      .onGeometryChange(for: CGFloat.self, of: \.size.height) { height = $0 }
      .environment(\.tallestCard, height / 2)
  }

  private func hasOpenCard(_ thread: Conversation?) -> Bool {
    thread?.writing?.shown.map { $0.isOpen || $0.first != nil } ?? false
  }

  private var isBeside: Binding<Bool> {
    Binding {
      opened != nil
    } set: { shown in
      if !shown { close() }
    }
  }

  private var conversation: some View {
    ZStack {
      if let main {
        let card = main.writing?.shown?.first

        if main.items.isEmpty || card != nil {
          greeting(isClosed: main.writing?.isClosed == true, card: card) {
            main.writing?.shown?.first = nil
          }
        } else {
          ConversationScreen(conversation: main, opened: opened, openThread: open)
        }
      } else {
        Unready(isLost: connection == .lost, lumkin: lumkin)
      }
    }
    .modifier(OpensFirstCard(main: main))
  }

  private func greeting(
    isClosed: Bool, card: CardPage?, close: @escaping () -> Void
  ) -> some View {
    SetupPage(
      title: isClosed ? String(words: .Words.helloTitle) : Clock().greeting,
      words: card == nil
        ? String(words: isClosed ? .Words.helloConnect : .Words.helloAsk) : nil,
      showsFlame: false
    ) {
      if let card {
        FirstCard(page: card, close: isClosed && main?.items.isEmpty == true ? nil : close)
          .environment(
            \.closesCardsWithEscape,
            main?.writing?.shown?.isOpen != true && !(usesSide && hasOpenCard(side)))
      }
    }
    .modifier(ArrivesWithCard(page: card))
  }
}

private struct SideThread: View {
  let side: Conversation?
  let opened: String?
  let isLost: Bool
  let lumkin: String
  let close: () -> Void

  var body: some View {
    Group {
      if let side {
        ConversationScreen(conversation: side)
          .contentMargins(.top, .space24, for: .scrollContent)
      } else {
        Unready(isLost: isLost, lumkin: lumkin)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .safeAreaBar(edge: .bottom, spacing: 0) {
      if let writing = side?.writing {
        Dock(
          writing: writing.withoutBroken, label: String(words: .Words.threadReply),
          isOffline: isLost,
          ground: .recessed)
      }
    }
    .modifier(MovesWithCards(cards: side?.writing?.shown))
    .id(opened)
    .modifier(TakesDrops(typed: side?.writing?.typed, taken: NSPasteboard.dropped))
    .modifier(FadesUnderBar(ground: .recessed))
    .toolbar { if opened != nil { bar } }
  }

  @ToolbarContentBuilder private var bar: some ToolbarContent {
    ToolbarItem(placement: .principal) {
      Text(.Words.threadTitle)
        .font(.lumkinLabel)
        .fontWeight(.semibold)
        .foregroundStyle(.ink)
        .accessibilityAddTraits(.isHeader)
    }
    .sharedBackgroundVisibility(.hidden)
    ToolbarItem(placement: .cancellationAction) {
      Button(action: close) { Icon(image: .X, size: 16) }
        .accessibilityLabel(.Words.buttonsClose)
        .help(Text(.Words.buttonsClose))
    }
  }
}

private struct FadesUnderBar: ViewModifier {
  let ground: Color

  func body(content: Content) -> some View {
    content
      .scrollEdgeEffectHidden(for: .top)
      .background { Rectangle().fill(ground).ignoresSafeArea() }
      .overlay {
        GeometryReader { room in
          let bar = room.safeAreaInsets.top

          VStack(spacing: 0) {
            Rectangle().fill(ground).frame(height: bar)
            LinearGradient(
              colors: [ground, ground.opacity(0)], startPoint: .top, endPoint: .bottom
            )
            .frame(height: .space12)
          }
          .offset(y: -bar)
        }
        .allowsHitTesting(false)
      }
  }
}

private struct KeepsBar: ToolbarContent {
  var body: some ToolbarContent {
    ToolbarItem { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) }
      .sharedBackgroundVisibility(.hidden)
  }
}

private struct Unready: View {
  let isLost: Bool
  let lumkin: String

  var body: some View {
    if isLost {
      SetupPage(title: String(words: .Words.threadUnreachable), words: lumkin, showsFlame: false) {}
    } else {
      Loading()
    }
  }
}
