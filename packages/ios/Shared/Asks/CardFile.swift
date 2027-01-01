import SwiftUI
import UniformTypeIdentifiers
import WebKit

@Observable final class CardFile: WebPage.DialogPresenting {
  var isPicking = false

  @ObservationIgnored private var answer: CheckedContinuation<URL?, Never>?
  @ObservationIgnored private var opened: URL?

  func handleFileInputPrompt(
    parameters: WKOpenPanelParameters, initiatedBy frame: WebPage.FrameInfo
  ) async -> WebPage.FileInputPromptResult {
    guard let file = await pick() else { return .cancel }

    return .selected([file])
  }

  func pick() async -> URL? {
    finish(with: nil)
    return await withCheckedContinuation {
      answer = $0
      isPicking = true
    }
  }

  func finish(with file: URL?) {
    guard let answer else { return }

    self.answer = nil
    if let file {
      close()
      if file.startAccessingSecurityScopedResource() { opened = file }
    }
    answer.resume(returning: file)
  }

  func close() {
    opened?.stopAccessingSecurityScopedResource()
    opened = nil
  }
}

struct PicksFile: ViewModifier {
  @Bindable var file: CardFile

  func body(content: Content) -> some View {
    content
      .fileImporter(
        isPresented: $file.isPicking, allowedContentTypes: [.item], allowsMultipleSelection: false
      ) {
        file.finish(with: (try? $0.get())?.first)
      } onCancellation: {
        file.finish(with: nil)
      }
      .onDisappear {
        guard !file.isPicking else { return }

        file.finish(with: nil)
        file.close()
      }
  }
}
