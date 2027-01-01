import SwiftUI

struct Writing {
  @Late var draft: Binding<String>
  var problem: String?
  var isClosed = false
  var isWorking = false
  var isChecking = false
  var startsTyping = false
  var startedTyping: () -> Void = {}
  var edited: Asked?
  var send: () -> Void = {}
  var stop: () -> Void = {}
  var recorder: Recorder?
  var talking = Talking()
  var record: () -> Void = {}
  var cancelRecording: () -> Void = {}
  var playRecording: () -> Void = {}
  var stopRecording: () -> Void = {}
  var sendRecording: () -> Void = {}
  var attached: [Attached] = []
  var attaching = Attaching()
  var broken: [OpenCard] = []
  var cards: [OpenCard] = []
  var shown: ShownCards?
  var page: (OpenCard) -> CardPage = { CardPage($0, at: URL(filePath: "/")) }
  var newSignIns: [NewSignIn] = []
  var release: ReleaseNotice?
  var updatedTo: String?
  var goal: Goal?
  var offer: Offer?
  var answer: (NewSignIn, NewSignIn.Answer) async throws -> Void = { _, _ in }
  var answerRelease: (ReleaseNotice, ReleaseNotice.Answer) async throws -> Void = { _, _ in }

  var typed: Typed {
    Typed(
      draft: draft, isClosed: isClosed, isWorking: isWorking, send: send, stop: stop,
      attached: attached, attaching: attaching, started: startedTyping)
  }

  var isRecording: Bool { recorder.map { $0.state != .idle } ?? false }

  var canRecord: Bool { (draft.wrappedValue.isBlank || talking.isDown) && !isClosed }

  var canSendRecording: Bool {
    attached.allSatisfy { $0.state == .ready } && attached.count < Attachments.most
      && recorder?.canSend == true
  }

  var waiting: [OpenCard] {
    newSignIns.map(\.card) + broken + cards + (release.map { [$0.card] } ?? [])
  }

  var withoutBroken: Writing {
    var writing = self
    writing.broken = []
    return writing
  }
}
