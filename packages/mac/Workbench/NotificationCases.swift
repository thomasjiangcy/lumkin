import SwiftUI

private struct Offered: View {
  var opened: String?

  @State private var isOffered = true

  var body: some View {
    SampleScreen(
      main: Conversation(items: trip, writing: writing(isOffered && opened == nil)),
      side: Conversation(items: family, writing: writing(isOffered)), opened: opened)
  }

  private func writing(_ isOffered: Bool) -> Writing {
    let answered = { self.isOffered = false }

    return Writing(
      draft: .constant(""), offer: isOffered ? Offer(turnOn: answered, putOff: answered) : nil)
  }
}

let notifications = [
  Case("Notifications/offer", Offered()),
  Case("Notifications/offer-thread", Offered(opened: "3")),
]
