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
      scan: scan, paste: paste
    )
    .onAppear {
      if account.endedByLumkin { say(.signedOut) }
    }
    .sheet(isPresented: $scanning) {
      NavigationStack {
        CodeScanner(read: scanned, failed: scannerFailed)
          .ignoresSafeArea()
          .toolbar {
            Button(.Words.buttonsCancel, role: .cancel) { scanning = false }
          }
      }
    }
  }

  private func say(_ problem: ConnectScreen.Problem) {
    self.problem = problem
    announce(String(localized: problem.words))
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

  private func paste() {
    if let text = UIPasteboard.general.string { connect(with: text) }
  }

  private func scannerFailed() {
    scanning = false
    say(.noScanner)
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
