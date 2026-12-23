import SwiftUI
import Vision
import VisionKit

struct CodeScanner: UIViewControllerRepresentable {
  final class Reader: DataScannerViewControllerDelegate {
    private let read: (String) -> Void
    private let failed: () -> Void

    init(read: @escaping (String) -> Void, failed: @escaping () -> Void) {
      self.read = read
      self.failed = failed
    }

    func start(_ scanner: DataScannerViewController) {
      do {
        try scanner.startScanning()
      } catch {
        Task { failed() }
      }
    }

    func dataScanner(
      _ scanner: DataScannerViewController,
      becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable
    ) {
      failed()
    }

    func dataScanner(
      _ scanner: DataScannerViewController, didAdd added: [RecognizedItem],
      allItems: [RecognizedItem]
    ) {
      for case .barcode(let code) in added {
        if let text = code.payloadStringValue { read(text) }
      }
    }
  }

  @Environment(\.scenePhase) private var scenePhase

  let read: (String) -> Void
  let failed: () -> Void

  func makeCoordinator() -> Reader {
    Reader(read: read, failed: failed)
  }

  func makeUIViewController(context: Context) -> DataScannerViewController {
    let scanner = DataScannerViewController(
      recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
    scanner.delegate = context.coordinator
    return scanner
  }

  func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
    if scenePhase == .active, !scanner.isScanning { context.coordinator.start(scanner) }
  }

  static func dismantleUIViewController(
    _ scanner: DataScannerViewController, coordinator: Reader
  ) {
    scanner.stopScanning()
  }
}
