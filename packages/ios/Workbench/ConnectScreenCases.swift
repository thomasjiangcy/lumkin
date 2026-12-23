private func connect(
  canScan: Bool = true, connecting: Bool = false, problem: ConnectScreen.Problem? = nil
) -> ConnectScreen {
  ConnectScreen(
    canScan: canScan, connecting: connecting, problem: problem, scan: {}, paste: {})
}

let connectScreen =
  [
    Case("ConnectScreen/ready", connect()),
    Case("ConnectScreen/no-scanner", connect(canScan: false)),
    Case("ConnectScreen/connecting", connect(connecting: true)),
  ]
  + ConnectScreen.Problem.allCases.map { problem in
    Case("ConnectScreen/\(problem)", connect(problem: problem))
  }
