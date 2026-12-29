import SwiftUI

private struct Sharer: View {
  var draft = ""
  var link: SharedLink?
  var files: [Attached] = []
  var isSending = false
  var problem: String?
  var isConnected = true

  var body: some View {
    LinearGradient(colors: [.orange, .teal], startPoint: .top, endPoint: .bottom)
      .ignoresSafeArea()
      .sheet(isPresented: .constant(true)) {
        ShareCard(
          typed: isConnected
            ? Typed(
              draft: .constant(draft), isWorking: isSending, attached: files, link: link,
              isShared: true) : nil,
          problem: problem)
      }
  }
}

private func page(_ title: String? = nil) -> SharedLink? {
  URL(string: "https://example.com/onsen").map { SharedLink(url: $0, title: title) }
}

private let onsen = page("Ten quiet onsen towns, worth a look")

private func photos(_ count: Int, _ state: Attached.State = .ready) -> [Attached] {
  (0..<count).map {
    Attached(
      id: "\($0)", name: "Lake \($0 + 1).jpg", photo: picture("larches"), isPicture: true,
      state: state)
  }
}

let sharing = [
  Case("share-photo", Sharer(files: photos(1))),
  Case("share-photos", Sharer(draft: "The lake this morning", files: photos(4))),
  Case("share-link", Sharer(link: onsen)),
  Case("share-link-untitled", Sharer(link: page())),
  Case("share-words", Sharer(draft: "Two jumpers, the good boots, and the blue hat.")),
  Case(
    "share-document",
    Sharer(files: [Attached(id: "0", name: "Packing list.pdf", about: "PDF · 48 KB")])),
  Case("share-sending", Sharer(files: photos(1, .uploading(0.4)), isSending: true)),
  Case(
    "share-not-sent",
    Sharer(draft: "Where is this?", link: onsen, problem: String(words: .Words.threadNotSent))),
  Case("share-too-many", Sharer(files: photos(10), problem: Attachments.tooMany)),
  Case(
    "share-not-connected",
    Sharer(problem: String(words: .Words.appConnectOpenFirst), isConnected: false)),
]
