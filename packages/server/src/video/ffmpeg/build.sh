#!/bin/sh
set -eu

version=9.1
checksum=1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir "$work/source" "$work/build"
curl --fail --silent --show-error --location --output "$work/ffmpeg.tar.xz" \
  "https://ffmpeg.org/releases/ffmpeg-$version.tar.xz"
echo "$checksum  $work/ffmpeg.tar.xz" | shasum --algorithm 256 --check
tar -xf "$work/ffmpeg.tar.xz" -C "$work/source" --strip-components 1
docker run --rm --network none \
  --volume "$here:/here:ro" --volume "$work/source:/source:ro" --volume "$work/build:/build" \
  emscripten/emsdk:7.0.5 sh /here/compile.sh
cp "$work/build/pictures.wasm" "$here/pictures.wasm"
