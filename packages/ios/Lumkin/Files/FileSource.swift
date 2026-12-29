import AVFoundation
import UIKit

nonisolated struct FileSource {
  let fetch: @MainActor (SentFile) async throws -> URL
  let touched: @MainActor (TouchedFile) async throws -> URL
  let asset: @MainActor (SentFile) -> AVURLAsset?
  let upload:
    @MainActor (PreparedFile, _ told: @escaping @MainActor (Double) -> Void) async throws ->
      SentFile
  let transcribe: @MainActor (PreparedFile) async throws -> SentFile.Transcript
}

extension FileSource {
  func picture(of file: SentFile, atLeast side: CGFloat) async throws -> UIImage {
    if file.isVideo {
      guard let asset = asset(file) else { throw CocoaError(.fileNoSuchFile) }
      return try await FileShelf.still(from: asset, atLeast: side)
    }
    return try await FileShelf.read(fetch(file), atLeast: side)
  }

  static func lumkin(_ session: Session, kept: KeptFiles) -> FileSource {
    let server = LumkinServer(address: session.address)

    return FileSource { file in
      guard let hash = file.hash else { throw CocoaError(.fileNoSuchFile) }
      let place = kept.place(for: file, hash: hash)

      if !kept.has(place) {
        let fetched = try await server.download(hash, as: session)
        try kept.keep(fetched, at: place)
      }
      return place
    } touched: { file in
      let fetched = try await server.download(file, as: session)
      return try kept.replace(fetched, at: kept.place(for: file))
    } asset: { file in
      file.hash.map { hash in
        let place = kept.place(for: file, hash: hash)
        return kept.has(place)
          ? AVURLAsset(url: place) : server.asset(hash, mediaType: file.mediaType, as: session)
      }
    } upload: { prepared, told in
      let uploaded = try await server.upload(
        prepared.place, mediaType: prepared.file.mediaType, as: session, told: told)
      var file = prepared.file

      file.hash = uploaded.hash
      file.mediaType = uploaded.mediaType
      try? kept.keep(prepared.place, at: kept.place(for: file, hash: uploaded.hash))
      return file
    } transcribe: { prepared in
      try await LumkinServer.persistently {
        try await server.transcribe(
          prepared.place, mediaType: prepared.file.mediaType, as: session)
      }
    }
  }
}
