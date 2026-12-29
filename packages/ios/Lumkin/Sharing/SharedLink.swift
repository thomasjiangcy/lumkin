import SwiftUI

struct SharedLink {
  let url: URL
  var title: String?

  var place: String { url.host() ?? url.absoluteString }

  var words: String { [title, url.absoluteString].compactMap(\.self).joined(separator: "\n") }
}

struct LinkTile: View {
  let link: SharedLink

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let title = link.title {
        Text(title).font(.lumkinSmall).fontWeight(.medium).foregroundStyle(.ink)
      }
      Text(link.place).font(.lumkinNote).foregroundStyle(.ink2)
    }
    .lineLimit(1)
    .padding(.space12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(.bg, in: .rect(cornerRadius: .cornerControl))
    .padding([.horizontal, .top], .space12)
    .padding(.bottom, .space4)
    .accessibilityElement(children: .combine)
  }
}
