import SwiftUI

struct NewSignInCard: View {
  let signIn: NewSignIn
  let answer: (NewSignIn, NewSignIn.Answer) async throws -> Void
  let close: () -> Void

  var body: some View {
    QuestionCard(
      card: signIn.card, note: signIn.question(),
      no: .init(
        answer: .notMine, words: .Words.newSignInNo, busy: .Words.newSignInSigningOut),
      yes: .init(answer: NewSignIn.Answer.mine, words: .Words.newSignInYes),
      answer: { try await answer(signIn, $0) }, close: close
    ) {}
  }
}
