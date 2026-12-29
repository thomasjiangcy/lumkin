import SwiftUI
import UniformTypeIdentifiers

struct TakesDrops: ViewModifier {
  let typed: Typed?

  @State private var isDropping = false

  func body(content: Content) -> some View {
    content
      .overlay { DropVeil(isShown: isDropping && isOpen) }
      .animation(.change, value: isDropping)
      .onDrop(of: [.item], isTargeted: $isDropping) { items in
        guard isOpen, let typed else { return false }

        let dropped = items.filter { $0.fileType != nil }
        let files = dropped.prefix(typed.room).compactMap(PickedFile.init(dropped:))
        typed.attach(files, of: dropped.count)
        return !files.isEmpty
      }
  }

  private var isOpen: Bool { typed?.isClosed == false }
}

struct DropVeil: View {
  let isShown: Bool

  var body: some View {
    if isShown {
      Text(.Words.filesDrop)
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
