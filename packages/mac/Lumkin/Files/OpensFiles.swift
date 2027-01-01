import QuickLook
import SwiftUI

struct OpensFiles: ViewModifier {
  var goal: Goal?

  @State private var opener = FileOpener()

  func body(content: Content) -> some View {
    content
      .environment(opener)
      .quickLookPreview($opener.document)
      .onChange(of: goal) {
        if goal != nil { opener.document = nil }
      }
  }
}
