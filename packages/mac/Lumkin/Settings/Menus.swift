import AppKit
import SwiftUI

struct Menus: Commands {
  let connected: OpenLumkin?
  let openNook: (Nook) -> Void

  private var threads: LiveThreads? { connected?.reachable }
  private var written: LiveThread? { connected?.written }
  private var recording: LiveThread? { connected?.recording }
  private var working: LiveThread? { connected?.working }

  var body: some Commands {
    CommandGroup(replacing: .newItem) {
      Button(String(words: .Words.menusAttach)) { written.map(pickFiles) }
        .keyboardShortcut("a", modifiers: [.command, .shift])
        .disabled(written == nil)
      if let recording {
        Button(String(words: .Words.menusStopRecording)) {
          Task { await recording.composer.stopRecording() }
        }
        .keyboardShortcut("r", modifiers: [.command, .shift])
        .disabled(!recording.composer.recorder.canSend)
      } else {
        Button(String(words: .Words.filesRecord)) {
          if let written { connected?.record(in: written) }
        }
        .keyboardShortcut("r", modifiers: [.command, .shift])
        .disabled(written?.canRecord != true)
      }
      Button(String(words: .Words.menusStopReplying)) {
        if let working { Task { await working.stop() } }
      }
      .keyboardShortcut(".")
      .disabled(working == nil)
      Divider()
      Button(String(words: .Words.threadClose)) { threads?.close() }
        .keyboardShortcut("w", modifiers: [.command, .shift])
        .disabled(threads?.side == nil)
    }
    CommandGroup(before: .toolbar) {
      Button(String(words: .Words.menusBiggerText)) { TextSize.grow() }
        .keyboardShortcut("+")
        .disabled(!TextSize.canGrow)
      Button(String(words: .Words.menusSmallerText)) { TextSize.shrink() }
        .keyboardShortcut("-")
        .disabled(!TextSize.canShrink)
      Button(String(words: .Words.menusUsualText)) { TextSize.reset() }
        .keyboardShortcut("0")
        .disabled(TextSize.isUsual)
      Divider()
    }
    CommandMenu(String(words: .Words.nooksTitle)) {
      if let nooks = connected?.lumkin.nooks, !nooks.isEmpty {
        ForEach(nooks) { nook in Button(nook.name) { openNook(nook) } }
      } else {
        Text(String(words: .Words.nooksNone))
      }
    }
    CommandGroup(replacing: .help) {}
  }

  private func pickFiles(for thread: LiveThread) {
    let composer = thread.composer
    let panel = NSOpenPanel()

    panel.allowsMultipleSelection = true
    guard let window = NSApp.mainWindow else { return }

    panel.beginSheetModal(for: window) { answer in
      if answer == .OK { composer.attachments.add(panel.urls.map(PickedFile.init(file:))) }
    }
  }
}

extension OpenLumkin {
  var reachable: LiveThreads? { !hasSheet && lumkin.threads.isSeen ? lumkin.threads : nil }

  var written: LiveThread? {
    guard let thread = reachable?.inUse, thread.isLoaded, lumkin.hasModel == true else {
      return nil
    }
    return thread
  }

  var recording: LiveThread? { reachable?.onScreen.first(where: \.isRecording) }

  var working: LiveThread? { reachable?.onScreen.first(where: \.isWorking) }

  func record(in thread: LiveThread) {
    shelf.audio.pause()
    Task { await lumkin.threads.record(in: thread) }
  }
}

extension LiveThreads {
  fileprivate var onScreen: [LiveThread] { [inUse, main] + [side].compactMap(\.self) }
}

extension LiveThread {
  fileprivate var isRecording: Bool { composer.recorder.state == .recording }

  var canRecord: Bool { composer.recorder.state == .idle && composer.draft.isBlank }
}
