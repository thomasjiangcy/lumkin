import SwiftUI

struct TextFieldWorkaround: View {
  let label: String
  @Binding var text: String

  @State private var timesWrittenAgain = 0

  var body: some View {
    let _ = timesWrittenAgain
    TextField(
      label,
      text: Binding {
        text
      } set: { written in
        if written == text { timesWrittenAgain += 1 }
        text = written
      },
      prompt: Text(label).foregroundStyle(Color.placeholder), axis: .vertical
    )
  }
}
