import SwiftUI
import UniformTypeIdentifiers

struct TakesDrops: ViewModifier {
  let writing: Writing?

  @State private var isDropping = false

  func body(content: Content) -> some View {
    content
      .overlay { DropVeil(isShown: isDropping && isOpen) }
      .animation(.change, value: isDropping)
      .onDrop(of: [.item], isTargeted: $isDropping) { items in
        guard isOpen, let writing else { return false }

        let room = max(Attachments.most - writing.attached.count, 0)
        let files = items.prefix(room).compactMap(PickedFile.init(dropped:))
        writing.attaching.add(files)
        if items.count > room { writing.attaching.say(Attachments.tooMany) }
        return !files.isEmpty
      }
  }

  private var isOpen: Bool { writing?.isClosed == false }
}

struct DropVeil: View {
  let isShown: Bool

  var body: some View {
    if isShown {
      Text("Drop files to attach them")
        .font(.lumkinLead)
        .foregroundStyle(.ink)
        .padding(.horizontal, .space16)
        .padding(.vertical, .space8)
        .background(.bg, in: .capsule)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background {
          RoundedRectangle(cornerRadius: .cornerCard)
            .strokeBorder(.ink3, style: StrokeStyle(lineWidth: 2, dash: [6, 6]))
            .padding(.space12)
        }
        .background { Rectangle().fill(.veil).ignoresSafeArea() }
        .transition(.opacity)
    }
  }
}
