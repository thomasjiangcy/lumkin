import SwiftUI

struct Above<Content: View>: UIViewControllerRepresentable {
  let content: Content?

  func makeUIViewController(context: Context) -> UIViewController { UIViewController() }

  func makeCoordinator() -> Shown { Shown() }

  func updateUIViewController(_ below: UIViewController, context: Context) {
    let shown = context.coordinator
    guard let content else { return shown.end() }

    let view = AnyView(content.environment(\.self, context.environment))
    if let screen = shown.screen {
      screen.rootView = view
    } else {
      let screen = UIHostingController(rootView: view)
      screen.modalPresentationStyle = .overFullScreen
      screen.view.backgroundColor = nil
      shown.screen = screen
      below.present(screen, animated: false)
    }
  }

  static func dismantleUIViewController(_ below: UIViewController, coordinator: Shown) {
    coordinator.end()
  }

  final class Shown {
    var screen: UIHostingController<AnyView>?

    func end() {
      screen?.dismiss(animated: false)
      screen = nil
    }
  }
}
