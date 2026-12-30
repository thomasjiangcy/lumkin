import SwiftUI

struct HasMessageOptions: ViewModifier {
  @State private var scrolling = Scrolling()

  func body(content: Content) -> some View {
    content
      .environment(scrolling)
      .onScrollPhaseChange { _, now in scrolling.isScrolling = now.isScrolling }
  }
}

@Observable private final class Scrolling { var isScrolling = false }

extension View {
  func options(for bubble: Bubble, showsSteps: Bool) -> some View {
    modifier(MessageOptions(message: bubble.message, mine: bubble.mine, open: bubble.open))
  }
}

private struct MessageOptions: ViewModifier {
  let message: Message
  let mine: Bool
  let open: (() -> Void)?

  @Environment(Scrolling.self) private var scrolling: Scrolling?
  @State private var isPointedAt = false

  func body(content: Content) -> some View {
    content
      .environment(\.messageMenu, menu)
      .contentShape(.rect)
      .contextMenu { ForEach(menu.options) { Button($0.words, action: $0.act) } }
      .modifier(
        MessageBar(
          message: message, open: open, isShown: isPointedAt && scrolling?.isScrolling != true)
      )
      .onHover { inside in withAnimation(.press) { isPointedAt = inside } }
      .accessibilityElement(children: .contain)
      .accessibilityLabel(mine ? .Words.threadYou : "Lumkin")
      .accessibilityActions { ForEach(menu.options) { Button($0.words, action: $0.act) } }
  }

  private var menu: MessageMenu { MessageMenu(message: message, open: open) }
}

struct MessageMenu {
  struct Option: Identifiable {
    let id: String
    let act: () -> Void

    var words: String { id }
  }

  var options: [Option] = []

  init() {}

  init(message: Message, open: (() -> Void)?) {
    if let open { options.append(Option(id: String(words: .Words.threadReply), act: open)) }
    if !message.text.isEmpty {
      options.append(Option(id: String(words: .Words.buttonsCopyMessage), act: message.copy))
    }
  }
}

extension EnvironmentValues {
  @Entry var messageMenu = MessageMenu()
}

struct MessageBar: ViewModifier {
  let message: Message
  let open: (() -> Void)?
  let isShown: Bool

  func body(content: Content) -> some View {
    content.overlay {
      if isShown, message.at != nil || open != nil || !message.text.isEmpty {
        TopCorner { bar }.transition(.opacity)
      }
    }
  }

  private var bar: some View {
    HStack(spacing: 0) {
      if let at = message.at {
        Text(Clock().time(at))
          .font(.lumkinNote)
          .foregroundStyle(.ink2)
          .padding(.horizontal, .space6)
      }
      if let open { button(.Words.threadReply, .reply, open) }
      if !message.text.isEmpty { button(.Words.buttonsCopyMessage, .copy, message.copy) }
    }
    .padding(.horizontal, .space4)
    .frame(minHeight: 32)
    .background {
      RoundedRectangle(cornerRadius: .cornerControl).fill(.paper).strokeBorder(.hairline)
    }
    .fixedSize()
    .accessibilityHidden(true)
  }

  private func button(
    _ words: LocalizedStringResource, _ image: ImageResource, _ act: @escaping () -> Void
  ) -> some View {
    Button(action: act) { Icon(image: image, size: 16) }
      .buttonStyle(.barButton)
      .help(Text(words))
  }
}

nonisolated private struct TopCorner: Layout {
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    proposal.replacingUnspecifiedDimensions()
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    subviews[0].place(
      at: CGPoint(x: bounds.maxX - .space8, y: bounds.minY + .space8), anchor: .bottomTrailing,
      proposal: .unspecified)
  }
}

extension Message {
  func copy() {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
  }
}
