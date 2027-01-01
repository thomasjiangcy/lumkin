import SwiftUI

struct HasMessageOptions: ViewModifier {
  @State private var lifting = Lifting()

  func body(content: Content) -> some View {
    content
      .modifier(ClosesKeyboard())
      .environment(lifting)
      .background {
        Above(
          content: lifting.held.map { held in
            LiftedMessage(held: held, place: lifting.place, isLifted: $lifting.isLifted) {
              lifting.putBack(then: $0)
            }
          })
      }
      .sensoryFeedback(.impact, trigger: lifting.held?.id) { $1 != nil }
  }
}

@Observable final class Lifting {
  private(set) var held: Held?
  var place = CGRect.zero
  var isLifted = false

  func lift(_ message: Held) {
    UIApplication.shared.closeKeyboard()
    place = message.lifted.place
    held = message
  }

  func putBack(then act: (() -> Void)?) {
    isLifted = false
    held = nil
    act?()
  }
}

extension View {
  func options(for bubble: Bubble, showsSteps: Bool) -> some View {
    modifier(MessageOptions(bubble: bubble, showsSteps: showsSteps))
  }
}

private struct MessageOptions: ViewModifier {
  let bubble: Bubble
  let showsSteps: Bool

  @Environment(Lifting.self) private var lifting: Lifting?
  @State private var drawn = Drawn()

  func body(content: Content) -> some View {
    content
      .environment(drawn)
      .contentShape(.rect)
      .onTapGesture { if !isCopy { bubble.open?() } }
      .onGeometryChange(for: CGSize.self, of: \.size) { drawn.size = $0 }
      .gesture(
        Hold(isEnabled: !isCopy && (bubble.open != nil || !bubble.message.text.isEmpty)) {
          lift(from: $0)
        }
      )
      .accessibilityElement(children: .contain)
      .accessibilityLabel(bubble.mine ? .Words.threadYou : "Lumkin")
      .accessibilityActions {
        if !isCopy {
          if let open = bubble.open { Button(.Words.threadReply, action: open) }
          if !bubble.message.text.isEmpty {
            Button(.Words.buttonsCopy, action: bubble.message.copy)
          }
        }
      }
      .disabled(isHeld)
      .opacity(isHeld && lifting?.isLifted == true ? 0 : 1)
      .background {
        if isHeld {
          Rectangle().hidden().onGeometryChange(for: CGRect.self) {
            $0.frame(in: .global)
          } action: {
            lifting?.place = $0
          }
        }
      }
  }

  private var isCopy: Bool { bubble.lifted != nil }

  private var isHeld: Bool { !isCopy && lifting?.held?.id == bubble.id }

  private func lift(from corner: CGPoint) {
    lifting?.lift(
      Held(
        id: bubble.id, message: bubble.message, mine: bubble.mine, last: bubble.last,
        lifted: Lifted(
          place: CGRect(origin: corner, size: drawn.size), words: drawn.words,
          showsSteps: showsSteps),
        open: bubble.open))
  }
}

@Observable private final class Drawn {
  @ObservationIgnored var size = CGSize.zero
  @ObservationIgnored var words: CGSize?
}

struct MessageWords: View {
  let text: String
  let mine: Bool
  let lifted: Lifted?
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @Environment(Drawn.self) private var drawn: Drawn?

  var body: some View {
    if let lifted {
      SelectableText(
        words: mine ? .plain(text) : .said(text), color: mine ? .onAccent : .ink,
        was: mine ? nil : lifted.words)
    } else if mine {
      LongWords(text: text, toggle: toggle)
    } else {
      Said(text: text).onGeometryChange(for: CGSize.self, of: \.size) { drawn?.words = $0 }
    }
  }
}

struct PlainWords: View {
  let text: String

  var body: some View {
    Text(verbatim: text)
      .font(.lumkinBody)
      .lineHeight(.multiple(factor: .leadingMessage))
  }
}

extension Message {
  func copy() { UIPasteboard.general.string = text }
}
