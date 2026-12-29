import SwiftUI

nonisolated struct Nook: Decodable, Equatable, Identifiable {
  let id: String
  let name: String
  let scene: String
  var sharedBy: Sharer?

  struct Sharer: Decodable, Equatable {
    let name: String?
  }
}

nonisolated enum NookPlace: Hashable {
  case list
  case nook(id: String, name: String, inside: String = "")

  init?(_ link: URL, on lumkin: ServerAddress) {
    guard ServerAddress(link.absoluteString) == lumkin else { return nil }
    let parts = link.path(percentEncoded: true).split(separator: "/", maxSplits: 2)
    guard parts.first == "nooks", !link.pathComponents.contains("..") else { return nil }

    if parts.count == 1 {
      self = .list
    } else {
      guard UUID(uuidString: String(parts[1])) != nil else { return nil }
      let query = link.query(percentEncoded: true).map { "?\($0)" } ?? ""

      self = .nook(
        id: String(parts[1]), name: "", inside: (parts.count > 2 ? "/\(parts[2])" : "") + query)
    }
  }
}

@Observable final class OpenNooks {
  var places: [NookPlace]

  init(_ places: [NookPlace] = []) { self.places = places }

  func open(_ place: NookPlace) {
    guard case .nook(let id, _, let inside) = place, case .nook(id, _, let shown) = places.last
    else {
      if places.last != place { places.append(place) }
      return
    }

    if !inside.isEmpty && inside != shown { places[places.count - 1] = place }
  }
}

extension Nook {
  var drawing: ImageResource {
    switch scene {
    case "reading": .nookReading
    case "watering": .nookWatering
    case "keys": .nookKeys
    case "music": .nookMusic
    case "photos": .nookPhotos
    case "stars": .nookStars
    default: .nookResting
    }
  }

  static func play(of scene: String?) -> NookPlay {
    switch scene {
    case "reading": .reading
    case "watering": .watering
    case "keys": .keys
    case "music": .music
    case "photos": .photos
    case "stars": .stars
    default: .resting
    }
  }
}
