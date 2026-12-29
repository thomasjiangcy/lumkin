import SwiftUI
import Testing
import UIKit
import UniformTypeIdentifiers

@testable import Lumkin

@Observable private final class Pasted {
  var draft = ""
  var files: [PickedFile] = []
  var problem: String?
}

private struct Box: View {
  @Bindable var pasted: Pasted
  var attached = 0
  var startsTyping = true

  var body: some View {
    Dock(
      writing: Writing(
        draft: $pasted.draft, startsTyping: startsTyping,
        attached: (0..<attached).map { Attached(id: "\($0)", name: "packing.txt") },
        attaching: Attaching(add: { pasted.files += $0 }, say: { pasted.problem = $0 })),
      label: "Write to Lumkin", isOffline: false, ground: .bg)
  }
}

private struct BoxUnderASheet: View {
  let main: Pasted
  let side: Pasted

  var body: some View {
    VStack {
      Spacer()
      Box(pasted: main, startsTyping: false)
    }
    .sheet(isPresented: .constant(true)) {
      VStack {
        Spacer()
        Box(pasted: side)
      }
    }
  }
}

private func item(_ types: (UTType, Data)..., named name: String? = nil) -> NSItemProvider {
  let item = NSItemProvider()
  item.suggestedName = name
  for (type, data) in types {
    item.registerDataRepresentation(for: type, visibility: .all) { done in
      done(data, nil)
      return nil
    }
  }
  return item
}

private let boots = Data("Boots".utf8)

private let dot = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).pngData {
  $0.fill($0.format.bounds)
}

extension UIView {
  fileprivate var typing: UIView? {
    isFirstResponder ? self : subviews.lazy.compactMap(\.typing).first
  }
}

private func paste(
  _ items: [NSItemProvider], into view: some View, afterCopyingAPicture: Bool = false,
  until isPasted: () -> Bool
) async throws {
  let window = try shown(view)
  try await until("It's typing") { window.typing != nil }
  let field = try #require(window.typing as? UITextView)
  field.allowsEditingTextAttributes = afterCopyingAPicture
  #expect(field.canPaste(items))
  field.paste(itemProviders: items)
  try await until("It's pasted", isPasted)
  window.isHidden = true
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct PastingTests {
  private func pasted(_ items: NSItemProvider...) async throws -> Pasted {
    let pasted = Pasted()
    try await paste(items, into: Box(pasted: pasted)) {
      !pasted.files.isEmpty || !pasted.draft.isEmpty
    }
    return pasted
  }

  @Test func attachesAPicture() async throws {
    let pasted = try await pasted(item((.png, dot)))
    #expect(pasted.draft.isEmpty)
    let file = try #require(pasted.files.first)
    #expect(file.isPicture)
    #expect(try await Data(contentsOf: file.fetch()) == dot)
  }

  @Test func attachesDocuments() async throws {
    let pasted = try await pasted(
      item((.pdf, Data("%PDF".utf8))), item((.commaSeparatedText, boots), named: "list.csv"))
    #expect(pasted.files.map(\.type) == [.pdf, .commaSeparatedText])
    #expect(pasted.draft.isEmpty)
  }

  @Test func attachesThePictureAndNotItsLink() async throws {
    let link = Data("https://example.com/dot.png".utf8)
    let pasted = try await pasted(item((.url, link), (.png, dot)))
    #expect(pasted.files.map(\.type) == [.png])
  }

  @Test(arguments: [false, true]) func pastesWordsAsWords(afterAPicture: Bool) async throws {
    let words =
      afterAPicture
      ? item((.png, dot), (.utf8PlainText, boots)) : item((.utf8PlainText, boots), (.png, dot))
    let pasted = try await pasted(words)
    #expect(pasted.draft == "Boots")
    #expect(pasted.files.isEmpty)
  }

  @Test func pastesWordsAsWordsAfterCopyingAPicture() async throws {
    let pasted = Pasted()
    let words = item((.png, dot), (.utf8PlainText, boots))
    try await paste([words], into: Box(pasted: pasted), afterCopyingAPicture: true) {
      !pasted.files.isEmpty || !pasted.draft.isEmpty
    }
    #expect(pasted.draft == "Boots")
    #expect(pasted.files.isEmpty)
  }

  @Test func pastesPlainWords() async throws {
    let pasted = try await pasted(item((.utf8PlainText, boots)))
    #expect(pasted.draft == "Boots")
  }

  @Test func pastesANamedLinkAsWords() throws {
    let link = Data("https://example.com".utf8)
    let named = item((.url, link), (.utf8PlainText, link), named: "Example")
    #expect(named.fileType == nil)
  }

  @Test func attachesNoMoreThanFit() async throws {
    let pasted = Pasted()
    try await paste(
      [item((.png, dot)), item((.jpeg, dot)), item((.png, dot))],
      into: Box(pasted: pasted, attached: 8)
    ) { pasted.problem == Attachments.tooMany }
    #expect(pasted.files.map(\.type) == [.png, .jpeg])
  }

  @Test func attachesToTheThreadOnTop() async throws {
    let main = Pasted()
    let side = Pasted()
    try await paste([item((.png, dot))], into: BoxUnderASheet(main: main, side: side)) {
      !main.files.isEmpty || !side.files.isEmpty
    }
    #expect(side.files.count == 1)
    #expect(main.files.isEmpty)
  }
}
