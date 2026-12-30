import AppKit
import SwiftUI

struct Menus: Commands {
  let connected: OpenLumkin?
  let openNook: (Nook) -> Void

  private var threads: LiveThreads? {
    guard let threads = connected?.lumkin.threads, threads.isSeen else { return nil }
    return threads
  }

  private var canWrite: Bool { threads != nil && connected?.lumkin.hasModel == true }

  var body: some Commands {
    CommandGroup(replacing: .newItem) {
      Button(String(words: .Words.menusAttach)) { connected?.pickFiles() }
        .keyboardShortcut("a", modifiers: [.command, .shift])
        .disabled(!canWrite)
      Button(String(words: isRecording ? .Words.menusStopRecording : .Words.filesRecord)) {
        connected?.toggleRecording()
      }
      .keyboardShortcut("r", modifiers: [.command, .shift])
      .disabled(!canWrite || !(isRecording || connected?.current.composer.draft.isBlank == true))
      Button(String(words: .Words.menusStopReplying)) { connected?.stopReplying() }
        .keyboardShortcut(".")
        .disabled(threads == nil || connected?.current.isWorking != true)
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

  private var isRecording: Bool { connected?.current.composer.recorder.state == .recording }
}

extension OpenLumkin {
  var current: LiveThread { lumkin.threads.side ?? lumkin.threads.main }

  func pickFiles() {
    let composer = current.composer
    let panel = NSOpenPanel()

    panel.allowsMultipleSelection = true
    panel.begin { answer in
      if answer == .OK { composer.attachments.add(panel.urls.map(PickedFile.init(file:))) }
    }
  }

  func toggleRecording() {
    let thread = current

    if thread.composer.recorder.state == .recording {
      Task { await thread.composer.stopRecording() }
    } else {
      shelf.audio.pause()
      Task { await lumkin.threads.record(in: thread) }
    }
  }

  func stopReplying() {
    let thread = current
    Task { await thread.stop() }
  }
}
