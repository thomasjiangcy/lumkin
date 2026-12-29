import SwiftUI

final class ShareController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    loadFonts()
    Aside.empty()

    let page = UIHostingController(
      rootView: SharePage(
        items: extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? [],
        session: try? SavedSession(service: "session").read()
      ) { [weak self] in
        self?.extensionContext?.completeRequest(returningItems: nil)
      }
      .followsLanguage())

    addChild(page)
    page.view.frame = view.bounds
    page.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    page.view.backgroundColor = .clear
    view.addSubview(page.view)
    page.didMove(toParent: self)
  }
}
