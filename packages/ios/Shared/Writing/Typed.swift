import SwiftUI

struct Typed {
  @Late var draft: Binding<String>
  var isClosed = false
  var isWorking = false
  var send: () -> Void = {}
  var stop: () -> Void = {}
  var attached: [Attached] = []
  var attaching = Attaching()
  var started: () -> Void = {}
  var link: SharedLink?
  var isShared = false

  var isEmpty: Bool { draft.wrappedValue.isBlank && attached.isEmpty && link == nil }

  var room: Int { max(Attachments.most - attached.count, 0) }

  func attach(_ files: [PickedFile], of count: Int) {
    attaching.add(files)
    if count > files.count { attaching.say(Attachments.tooMany) }
  }
}

struct Attaching {
  var add: ([PickedFile]) -> Void = { _ in }
  var remove: (Attached.ID) -> Void = { _ in }
  var retry: (Attached.ID) -> Void = { _ in }
  var say: (String) -> Void = { _ in }
}
