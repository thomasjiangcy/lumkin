import SwiftUI

struct Conversation {
  var items: [ThreadItem]
  var earlierChanges = 0
  var earlier = LiveThread.Earlier.none
  var loadEarlier: () -> Void = {}
  var showEarlier: () -> Void = {}
  var letGoOfEarlier: () -> Void = {}
  var edit: ((Asked) -> Void)?
  var sent = 0
  var goal: Goal?
  var writing: Writing?
  var letters = Letters()
}

struct ConversationScreen: View {
  let conversation: Conversation
  var opened: String?
  var openThread: ((String) -> Void)?

  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(FileShelf.self) private var shelf
  @State private var position = ScrollPosition()
  @State private var follows = true
  @State private var place = Place()
  @State private var isAway = false
  @State private var glides = 0
  @State private var held: Held?
  @State private var heldPlace = CGRect.zero
  @State private var isLifted = false
  @State private var reached: Goal?

  private var items: [ThreadItem] { conversation.items }

  var body: some View {
    GeometryReader { room in conversation(filling: room.size.height) }
      .background {
        Above(
          content: held.map { held in
            LiftedMessage(held: held, place: heldPlace, isLifted: $isLifted) {
              put(back: held, then: $0)
            }
          })
      }
      .sensoryFeedback(.impact, trigger: held?.id) { $1 != nil }
      .modifier(OpensFiles(goal: conversation.goal))
  }

  private func conversation(filling height: CGFloat) -> some View {
    ScrollView {
      VStack(spacing: 0) {
        if conversation.earlier == .failed { EarlierFailed(tryAgain: conversation.loadEarlier) }
        ForEach(items.enumerated(), id: \.element.id) { index, _ in
          row(index)
            .geometryGroup()
            .padding(.top, gap(above: index))
            .transition(.rise(still: still))
            .onGeometryChange(for: CGFloat.self) {
              $0.frame(in: .named(Place.conversation)).minY
            } action: { [id = items[index].id] in
              place.tops[id] = $0
            }
        }
      }
      .transaction(value: items) { $0.animation = still || showsEarlier ? nil : .arrive }
      .frame(maxWidth: 620)
      .frame(maxWidth: .infinity)
      .padding(.horizontal, .space20)
      .padding(.bottom, .space24)
      .frame(minHeight: height, alignment: .bottom)
      .coordinateSpace(.named(Place.conversation))
      .modifier(
        MakesRoom(talking: conversation.writing?.talking, recorder: conversation.writing?.recorder))
    }
    .transaction(value: items) { $0.animation = nil }
    .defaultScrollAnchor(.bottom, for: .initialOffset)
    .scrollPosition($position)
    .transaction(value: glides) { $0.animation = still ? nil : .arrive }
    .onScrollGeometryChange(for: Room.self, of: Room.init) { before, now in
      settle(from: before, to: now)
    }
    .onScrollGeometryChange(for: Bool.self) {
      $0.contentOffset.y < $0.containerSize.height * 3
    } action: { _, isNear in
      place.isNearEarliest = isNear
      seeToEarlier()
    }
    .onScrollGeometryChange(for: CGFloat.self) {
      $0.contentOffset.y + $0.contentInsets.top
    } action: {
      place.top = $1
    }
    .onScrollGeometryChange(for: Bool.self, of: \.isAway) { _, away in
      if !away || place.isMovedByHand || !follows || still { isAway = away }
    }
    .onScrollPhaseChange { before, now, scroll in
      place.isMovedByHand = now != .idle && now != .animating
      place.isAtRest = now == .idle
      if now == .idle {
        noteWhere(scroll.geometry, movedByHand: before != .animating)
        isAway = scroll.geometry.isAway
        seeToEarlier()
      }
    }
    .onChange(of: conversation.earlier) { seeToEarlier() }
    .onChange(of: shelf.shapes) {
      if !place.isMovedByHand { followReply() }
    }
    .onChange(of: conversation.sent) { follows = true }
    .onChange(of: conversation.goal) { reachGoal() }
    .onChange(of: items) { before, now in
      if before.last != now.last {
        place.changedAt = .now
        if !reachGoal() { followReply() }
      }
    }
    .onAppear {
      if !reachGoal(), let new = items.first(where: { $0.kind == .new }) { start(at: new.id) }
    }
    .modifier(ClosesKeyboard())
    .mask {
      VStack(spacing: 0) {
        Rectangle().ignoresSafeArea(edges: [.top, .horizontal])
        LinearGradient(colors: [.ink, .clear], startPoint: .top, endPoint: .bottom)
          .frame(height: .space24)
          .ignoresSafeArea(edges: .horizontal)
      }
    }
    .overlay(alignment: .bottom) {
      JumpButton(isShown: isAway, jump: jump).padding(.bottom, .space4)
    }
  }

  @discardableResult private func reachGoal() -> Bool {
    guard let goal = conversation.goal, goal != reached,
      let item = items.first(where: { $0.event == goal.id })
    else { return false }

    reached = goal
    start(at: item.id)
    return true
  }

  private func start(at id: ThreadItem.ID) {
    Task {
      follows = place.tops[id].map { $0 - .space8 >= place.end } ?? true
      scroll(to: id)
      isAway = !follows
    }
  }

  private func jump() {
    follows = true
    glides += 1
    scrollToEnd()
  }

  private func seeToEarlier() {
    switch conversation.earlier {
    case .available where place.isNearEarliest: conversation.loadEarlier()
    case .ready where place.isAtRest: conversation.showEarlier()
    default: break
    }
  }

  private func toggle(_ id: ThreadItem.ID, toStart: Bool, _ change: @escaping () -> Void) {
    let start = place.tops[id] ?? 0
    let startsAbove = toStart && start < place.top

    follows = false
    if startsAbove { place.folding = (start, place.top) }
    withAnimation(still || startsAbove ? nil : toStart ? .change : .arrive, change) {
      follows = place.top >= place.end - 24
      place.isHeldAtEnd = follows
    }
  }

  private func settle(from before: Room, to now: Room) {
    place.end = now.content - now.size.height

    if let folding = place.folding {
      place.folding = nil
      let shrunk = before.content - now.content
      position.scrollTo(y: min(folding.top - shrunk, folding.start - .space8))
    } else if showsEarlier {
      place.earlierChanges = conversation.earlierChanges
      position.scrollTo(y: place.top + now.content - before.content)
    } else if place.isMovedByHand {
      return
    } else if follows, before.size != now.size || before.insets.bottom != now.insets.bottom {
      let turned = before.size.width != now.size.width
      let opening = place.openedAt.duration(to: .now) < .milliseconds(500)
      let slide: Animation? = still || turned || opening ? nil : .keyboard

      if place.isHeldAtEnd {
        withAnimation(slide) { scrollToEnd() }
      } else if let replyStart {
        Task { withAnimation(slide) { scroll(to: replyStart) } }
      }
    } else if before.content != now.content, place.changedAt.duration(to: .now) < .seconds(1) {
      followReply()
    }
  }

  private func noteWhere(_ scroll: ScrollGeometry, movedByHand: Bool) {
    let end = scroll.contentSize.height + scroll.contentInsets.bottom
    let isAtEnd = scroll.visibleRect.maxY >= end - 24
    let top = scroll.contentOffset.y + scroll.contentInsets.top
    let movedUp = top < place.restedAt - 1

    if movedByHand { place.isHeldAtEnd = isAtEnd }
    if isAtEnd {
      follows = true
      conversation.letGoOfEarlier()
    } else if movedByHand || movedUp {
      follows = false
    }
    place.restedAt = top
  }

  private func followReply() {
    Task {
      guard follows else { return }

      glides += 1
      if let replyStart, let top = place.tops[replyStart], top >= place.top {
        scroll(to: replyStart)
      } else {
        scrollToEnd()
      }
    }
  }

  private func scroll(to id: ThreadItem.ID) {
    guard let top = place.tops[id] else { return }

    place.isHeldAtEnd = top - .space8 >= place.end
    position.scrollTo(y: min(top - .space8, place.end))
  }

  private func scrollToEnd() {
    place.isHeldAtEnd = true
    position.scrollTo(y: place.end)
  }

  private var showsEarlier: Bool { place.earlierChanges != conversation.earlierChanges }

  private var replyStart: String? {
    let yours = items.lastIndex { if case .you = $0.kind { true } else { false } }
    return yours.flatMap { $0 + 1 < items.count ? items[$0 + 1].id : nil }
  }

  private func row(_ index: Int) -> some View {
    let item = items[index]
    let isHeld = held?.id == item.id

    return ConversationRow(
      shown: ConversationRow.Shown(
        item: item, last: isLast(index), isOpened: opened != nil && item.message?.event == opened,
        opensThreads: openThread != nil, isHeld: isHeld, isHidden: isHeld && isLifted,
        showsFrom: conversation.letters.showsFrom, still: still,
        canEdit: conversation.edit != nil && item.refused != conversation.writing?.edited),
      openThread: { openThread?($0) }, press: conversation.letters.press, lift: lift,
      moved: { heldPlace = $0 },
      toggle: { toStart, change in toggle(item.id, toStart: toStart, change) },
      edit: { conversation.edit?($0) }
    )
    .equatable()
  }

  private func lift(_ held: Held) {
    UIApplication.shared.closeKeyboard()
    heldPlace = held.lifted.place
    self.held = held
  }

  private func put(back held: Held, then act: (() -> Void)?) {
    isLifted = false
    self.held = nil
    act?()
  }

  private func isLast(_ index: Int) -> Bool {
    index + 1 == items.count || !items[index].isRun(with: items[index + 1])
  }

  private func gap(above index: Int) -> CGFloat {
    guard index > 0 else { return .space8 }
    let (before, now) = (items[index - 1], items[index])

    switch (before.kind, now.kind) {
    case (_, .day): return .space32
    case (.day, _): return .space16
    case (_, .new): return .space24
    case (.new, _): return .space16
    case (.you(let message), .you), (.lumkin(let message), .lumkin):
      return before.isRun(with: now) && message.thread == nil ? .space4 : .space16
    case (_, .you): return .space32
    case (.lumkin, .letter), (.letter, .letter): return .space8
    default: return .space16
    }
  }
}

private final class Place {
  nonisolated static let conversation = "conversation"

  let openedAt = ContinuousClock.now
  var earlierChanges = 0
  var isNearEarliest = false
  var isAtRest = true
  var isMovedByHand = false
  var isHeldAtEnd = false
  var top: CGFloat = 0
  var end: CGFloat = 0
  var restedAt: CGFloat = 0
  var changedAt = ContinuousClock.now
  var tops: [ThreadItem.ID: CGFloat] = [:]
  var folding: (start: CGFloat, top: CGFloat)?
}

nonisolated extension ScrollGeometry {
  fileprivate var isAway: Bool {
    visibleRect.maxY < contentSize.height + contentInsets.bottom - 96
  }
}

nonisolated extension ThreadItem {
  fileprivate func isRun(with next: ThreadItem) -> Bool {
    switch (kind, next.kind) {
    case (.you, .you): true
    case (.lumkin(let message), .lumkin(let after)): message.from == nil && after.from == nil
    case (.lumkin(let message), .working): message.from == nil
    default: false
    }
  }
}

private struct EarlierFailed: View {
  let tryAgain: () -> Void

  var body: some View {
    VStack(spacing: 0) {
      Text(.Words.threadEarlierFailed).foregroundStyle(.ink2)
      Button(action: tryAgain) {
        Text(.Words.buttonsTryAgain).underline().frame(minHeight: 44).contentShape(.rect)
      }
      .buttonStyle(.quietPress)
      .foregroundStyle(.ink)
    }
    .font(.lumkinNote)
    .padding(.top, .space20)
  }
}

private nonisolated struct Room: Equatable {
  let size: CGSize
  let insets: EdgeInsets
  let content: CGFloat

  init(_ scroll: ScrollGeometry) {
    size = scroll.containerSize
    insets = scroll.contentInsets
    content = scroll.contentSize.height
  }
}
