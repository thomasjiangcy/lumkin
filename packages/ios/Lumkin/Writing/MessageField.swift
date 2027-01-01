import SwiftUI

typealias TypingFocus = FocusState<Bool>.Binding

struct MessageField: View {
  @Binding var text: String
  let label: String
  let typed: Typed
  let betweenLines: CGFloat
  let isTyping: TypingFocus
  let submit: () -> Void

  @State private var typing = Typing()
  @State private var finishedWord = false

  var body: some View {
    TextField(
      label, text: $text, prompt: Text(label).foregroundStyle(Color.placeholder), axis: .vertical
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
      if !finishedWord { submit() }
      finishedWord = false
    }
    .accessibilityLabel(label)
    .modifier(TakesPaste(typed: typed))
  }
}

private final class Typing {
  weak var view: UITextView?

  func finishWord() -> Bool {
    guard let view, view.isFirstResponder, view.markedTextRange != nil else { return false }

    view.unmarkText()
    return true
  }
}
