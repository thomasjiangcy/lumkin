import SwiftUI
import WebKit

struct HidesSpareScrollbar: ViewModifier {
  let page: CardPage

  @Environment(\.tallestCard) private var tallest

  func body(content: Content) -> some View {
    content.onChange(of: isSpare, initial: true) {
      Task {
        _ = try? await page.web.callJavaScript(
          "document.documentElement.style.scrollbarWidth = width",
          arguments: ["width": isSpare ? "none" : "auto"])
      }
    }
  }

  private var isSpare: Bool { page.isReady && !page.web.isLoading && page.height <= tallest }
}
