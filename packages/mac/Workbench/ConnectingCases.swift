import SwiftUI

private func connect(
  _ step: Connecting.Step, written: String = "", problem: Connecting.Problem? = nil
) -> ConnectScreen {
  ConnectScreen(
    written: .constant(written), step: step, problem: problem, connect: {}, showAgain: {},
    cancel: {})
}

private let home = ServerAddress("https://lumkin.example.com")

let connecting =
  [
    Case("Connecting/writing", connect(.writing)),
    Case("Connecting/written", connect(.writing, written: "lumkin.example.com")),
  ]
  + [home].compactMap(\.self).flatMap { home in
    [
      Case("Connecting/asked", connect(.asked(home))),
      Case("Connecting/asked-checking", connect(.checking(home))),
      Case("Connecting/checking", connect(.checking(home), written: home.name)),
      Case("Connecting/approving", connect(.approving(home.url))),
      Case("Connecting/finishing", connect(.finishing)),
    ]
  }
  + Connecting.Problem.allCases.map { problem in
    Case(
      "Connecting/\(problem)", connect(.writing, written: "lumkin.example.com", problem: problem))
  }
