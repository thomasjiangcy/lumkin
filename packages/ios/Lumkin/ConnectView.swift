import AVFoundation
import SwiftUI
import VisionKit

struct ConnectView: View {
  let account: Account

  @State private var scanning = false
  @State private var connecting = false
  @State private var problem: ConnectScreen.Problem?

  var body: some View {
    ConnectScreen(
      canScan: DataScannerViewController.isSupported, connecting: connecting, problem: problem,
      scan: scan, paste: { connect(with: UIPasteboard.general.string ?? "") }
    )
    .sheet(isPresented: $scanning) {
      NavigationStack {
        CodeScanner(read: scanned)
          .ignoresSafeArea()
          .toolbar {
            Button("Cancel", role: .cancel) { scanning = false }
          }
      }
    }
  }

  private func say(_ problem: ConnectScreen.Problem) {
    self.problem = problem
    announce(problem.words)
  }

  private func scan() {
    problem = nil

    Task {
      if await AVCaptureDevice.requestAccess(for: .video) {
        scanning = true
      } else {
        say(.noCamera)
      }
    }
  }

  private func scanned(_ text: String) {
    guard ConnectLink(text) != nil else { return }

    scanning = false
    connect(with: text)
  }

  private func connect(with text: String) {
    guard !connecting else { return }
    guard let link = ConnectLink(text) else {
      say(.notACode)
      return
    }

    connecting = true
    problem = nil

    Task {
      defer { connecting = false }

      do {
        try await account.connect(with: link)
      } catch LumkinServer.Failure.codeRefused {
        say(.used)
      } catch {
        say(.interrupted)
      }
    }
  }
}
