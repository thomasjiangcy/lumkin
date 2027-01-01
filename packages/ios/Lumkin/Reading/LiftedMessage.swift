import SwiftUI

struct Held: Identifiable {
  let id: ThreadItem.ID
  let message: Message
  let mine: Bool
  let last: Bool
  let lifted: Lifted
  let open: (() -> Void)?
}

struct LiftedMessage: View {
  let held: Held
  let place: CGRect
  @Binding var isLifted: Bool
  let putBack: (_ then: (() -> Void)?) -> Void

  @Environment(\.accessibilityReduceMotion) private var still
  @State private var isUp = false
  @State private var isClosing = false
  @State private var message = CGFloat.zero
  @State private var options = CGSize.zero
  @State private var position = ScrollPosition()

  var body: some View {
    GeometryReader { screen in
      let corner = screen.frame(in: .global).origin
      let room = Room(
        inside: screen.size.height, message: message, options: options.height,
        start: start.minY - corner.y)
      let place = (isClosing ? place : start).offsetBy(dx: -corner.x, dy: -corner.y)
      let above = min(max(room.top - place.minY, 0), message - room.height)
      let height = isUp ? room.height : min(room.height, place.height)
      let isCut = message > min(room.height, place.height + .space8)

      ZStack(alignment: .topLeading) {
        Rectangle()
          .fill(.scrim)
          .ignoresSafeArea()
          .opacity(isUp ? 1 : 0)
          .onTapGesture { close(to: above) }
          .accessibilityLabel(.Words.buttonsClose)
          .accessibilityAction { close(to: above) }
          .accessibilityAddTraits(.isButton)
        ScrollView {
          bubble.onGeometryChange(for: CGFloat.self, of: \.size.height) { message = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
        .scrollPosition($position)
        .frame(width: start.width, height: height)
        .clipShape(.rect(cornerRadius: .cornerBubble).inset(by: isCut ? CGFloat.zero : -.space24))
        .offset(x: start.minX - corner.x, y: isUp ? room.top : place.minY + above)
        Options(held: held) { close(to: above, then: $0) }
          .onGeometryChange(for: CGSize.self, of: \.size) { options = $0 }
          .scaleEffect(isUp || still ? 1 : 0.9, anchor: held.mine ? .topTrailing : .topLeading)
          .opacity(isUp ? 1 : 0)
          .offset(
            x: min(
              max((held.mine ? start.maxX - options.width : start.minX) - corner.x, .space16),
              screen.size.width - options.width - .space16),
            y: room.top + room.height + .space8)
      }
      .onChange(of: options.height > 0 && message > 0, initial: true) { _, isMeasured in
        guard isMeasured, !isUp else { return }

        position.scrollTo(y: above)
        isLifted = true
        withAnimation(still ? .arrive : .spring(duration: .arrive, bounce: 0.2)) { isUp = true }
      }
    }
    .ignoresSafeArea(.keyboard)
    .accessibilityAction(.escape) { close() }
  }

  private var start: CGRect { held.lifted.place }

  private var bubble: some View {
    Bubble(
      id: held.id, message: held.message, mine: held.mine, last: held.last, selected: false,
      open: held.open.map { open in { close(then: open) } }, lifted: held.lifted,
      toggle: { _, change in change() }
    )
    .frame(width: start.width)
  }

  private func close(to above: CGFloat = 0, then act: (() -> Void)? = nil) {
    isClosing = true
    withAnimation(.change) {
      position.scrollTo(y: above)
      isUp = false
    } completion: {
      putBack(act)
    }
  }
}

private struct Room {
  let top: CGFloat
  let height: CGFloat

  init(inside room: CGFloat, message: CGFloat, options: CGFloat, start: CGFloat) {
    let end = room - options - .space8

    height = min(message, max(end, 0))
    top = max(0, min(start, end - height))
  }
}

private struct Options: View {
  let held: Held
  let close: (_ then: (() -> Void)?) -> Void

  @ScaledMetric(relativeTo: .body) private var icon = 24

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let at = held.message.at {
        Text(Clock().time(at))
          .font(.lumkinNote)
          .foregroundStyle(.ink2)
          .padding(.top, .space8)
          .padding(.bottom, .space4)
      }
      if let open = held.open {
        option(.Words.threadReply, Icon(image: .reply, size: 20)) { close(open) }
      }
      if !held.message.text.isEmpty {
        option(.Words.buttonsCopy, Image(systemName: "document.on.document")) {
          held.message.copy()
          close(nil)
        }
      }
    }
    .padding(.horizontal, .space20)
    .padding(.vertical, .space8)
    .frame(minWidth: 220, alignment: .leading)
    .fixedSize()
    .glassEffect(.regular, in: .rect(cornerRadius: .space24))
  }

  private func option(
    _ words: LocalizedStringResource, _ image: some View, _ act: @escaping () -> Void
  ) -> some View {
    Button(action: act) {
      HStack(spacing: .space16) {
        image.frame(width: icon).accessibilityHidden(true)
        Text(words)
        Spacer(minLength: 0)
      }
      .font(.lumkinLead)
      .foregroundStyle(.ink)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.quietPress)
  }
}
