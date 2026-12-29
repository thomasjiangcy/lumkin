import SwiftUI

struct NewSignInSheet: View {
  let signIn: NewSignIn
  let answer: (NewSignIn, NewSignIn.Answer) async throws -> Void

  var body: some View {
    QuestionSheet(
      card: signIn.card, note: signIn.question(),
      no: .init(
        answer: .notMine, words: .Words.newSignInNo, busy: .Words.newSignInSigningOut),
      yes: .init(answer: NewSignIn.Answer.mine, words: .Words.newSignInYes),
      answer: { try await answer(signIn, $0) }
    ) {}
  }
}
