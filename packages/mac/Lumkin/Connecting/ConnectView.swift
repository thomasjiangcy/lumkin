import SwiftUI

struct ConnectView: View {
  let account: Account
  let connecting: Connecting

  var body: some View {
    @Bindable var connecting = connecting

    ConnectScreen(
      written: $connecting.written, step: connecting.step, problem: connecting.problem,
      connect: connecting.connect, showAgain: connecting.showAgain, cancel: connecting.cancel
    )
    .onAppear {
      if account.endedByLumkin { connecting.say(.signedOut) }
    }
    .onChange(of: connecting.problem) { _, problem in
      if let problem { announce(String(words: problem.words)) }
    }
  }
}
