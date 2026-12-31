import SwiftUI

struct Workbench: View {
  @AppStorage("case") private var opened = ""
  @AppStorage("dark") private var dark = false
  @AppStorage("large") private var large = false
  @AppStorage("controls") private var hasControls = true
  @State private var shelf = FileShelf(source: .bundled)

  private var index: Int? {
    cases.firstIndex { $0.id == opened }
  }

  var body: some View {
    Group {
      if let index {
        cases[index].screen
          .id(opened)
          .dynamicTypeSize(large ? .accessibility3 : .large)
          .safeAreaInset(edge: .bottom) { if hasControls { controls(from: index) } }
      } else {
        NavigationStack {
          List(cases) { shown in
            Button(shown.id) { opened = shown.id }
          }
          .navigationTitle("Workbench")
        }
      }
    }
    .environment(shelf)
    .onChange(of: opened) { KeptAppearance.follow(nil) }
    .preferredColorScheme(dark ? .dark : .light)
  }

  private func controls(from index: Int) -> some View {
    VStack(spacing: 8) {
      Text(opened).font(.footnote.monospaced())
      HStack(spacing: 28) {
        Button("All", systemImage: "list.bullet") { opened = "" }
        Button("Previous", systemImage: "chevron.left") { open(index - 1) }
        Button("Next", systemImage: "chevron.right") { open(index + 1) }
        Toggle("Dark", systemImage: "moon", isOn: $dark)
        Toggle("Large text", systemImage: "textformat.size", isOn: $large)
      }
      .labelStyle(.iconOnly)
      .toggleStyle(.button)
    }
    .dynamicTypeSize(.large)
    .padding(.horizontal, 20)
    .padding(.vertical, 12)
    .glassEffect(in: .rect(cornerRadius: 24))
  }

  private func open(_ index: Int) {
    opened = cases[(index + cases.count) % cases.count].id
  }
}
