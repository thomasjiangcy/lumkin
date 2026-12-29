import UIKit

enum ShareSheet {
  static func getReady() {
    _ = UIActivityViewController(activityItems: [], applicationActivities: nil)
  }
}
