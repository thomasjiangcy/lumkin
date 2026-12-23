import SwiftUI
import Vision
import VisionKit

struct CodeScanner: UIViewControllerRepresentable {
  final class Reader: DataScannerViewControllerDelegate {
    private let read: (String) -> Void

    init(read: @escaping (String) -> Void) {
      self.read = read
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

  func makeCoordinator() -> Reader {
    Reader(read: read)
  }

  func makeUIViewController(context: Context) -> DataScannerViewController {
    let scanner = DataScannerViewController(
      recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
    scanner.delegate = context.coordinator
    return scanner
  }

  func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
    if scenePhase == .active, !scanner.isScanning { try? scanner.startScanning() }
  }

  static func dismantleUIViewController(
    _ scanner: DataScannerViewController, coordinator: Reader
  ) {
    scanner.stopScanning()
  }
}
