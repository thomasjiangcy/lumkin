import SwiftUI

struct ShownThreads {
  let account: Account
  let server: LumkinServer
  let lumkin: LiveLumkin
  let shelf: FileShelf

  private var threads: LiveThreads { lumkin.threads }

  func shown(_ thread: LiveThread, and cards: [OpenCard] = [], offer: Offer? = nil)
    -> Conversation?
  {
    guard thread.isLoaded, let hasModel = lumkin.hasModel else { return nil }

    let composer = thread.composer
    let isClosed = !hasModel

    return Conversation(
      items: isClosed ? thread.items.filter { !$0.isWorking } : thread.items,
      earlierChanges: thread.earlierChanges, earlier: thread.earlier,
      loadEarlier: { Task { await thread.loadEarlier() } }, showEarlier: thread.showEarlier,
      letGoOfEarlier: thread.letGoOfEarlier,
      edit: isClosed ? nil : { composer.edit($0) }, sent: thread.sent, goal: threads.goal,
      writing: writing(in: thread, isClosed: isClosed, and: cards, offer: offer),
      letters: Letters(showsFrom: lumkin.hasSeveralEmails, press: thread.press))
  }

  private func writing(
    in thread: LiveThread, isClosed: Bool, and cards: [OpenCard], offer: Offer?
  ) -> Writing {
    let isMain = thread === threads.main
    let composer = thread.composer
    @Bindable var written = composer

    return Writing(
      draft: $written.draft, problem: thread.problem, isClosed: isClosed,
      isWorking: thread.isWorking, isChecking: composer.isChecking,
      startsTyping: thread.startsHere, startedTyping: { threads.use(thread) },
      edited: composer.edited,
      send: composer.send,
      stop: { Task { await thread.stop() } }, recorder: composer.recorder,
      talking: composer.talking,
      record: {
        shelf.audio.pause()
        Task { await threads.record(in: thread) }
      },
      cancelRecording: composer.cancelRecording,
      playRecording: {
        shelf.audio.pause()
        Task { await composer.recorder.togglePlaying() }
      },
      stopRecording: { Task { await composer.stopRecording() } },
      sendRecording: { Task { await composer.sendRecording() } },
      attached: composer.attachments.shown,
      attaching: Attaching(
        add: composer.attachments.add, remove: composer.attachments.remove,
        retry: composer.attachments.retry, say: composer.attachments.say),
      broken: lumkin.broken(in: thread) + cards,
      cards: isClosed ? [] : thread.cards,
      page: { CardPage($0, at: server.page(of: $0), on: server, kept: account.pages) },
      newSignIns: isMain ? lumkin.newSignIns : [],
      release: isMain ? lumkin.release : nil, updatedTo: isMain ? lumkin.updatedTo : nil,
      goal: threads.goal, offer: offer, answer: { try await server.answer($0, $1) },
      answerRelease: { try await server.answer($0, $1) })
  }
}
