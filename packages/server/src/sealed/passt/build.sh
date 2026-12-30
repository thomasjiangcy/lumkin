#!/bin/sh
set -eu

version=2026_12_23.4f22a85
checksum=b2982d0f86c1eb002cdc777768e32db495be2be807aeed8636692fba27888e27
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

curl --fail --silent --show-error --location --output "$work/passt.tar.gz" \
  "https://passt.top/passt/snapshot/passt-$version.tar.gz"
echo "$checksum  $work/passt.tar.gz" | shasum --algorithm 256 --check
for arch in x64:amd64 arm64:arm64; do
  source=$work/${arch%%:*}
  mkdir "$source"
  tar -xf "$work/passt.tar.gz" -C "$source" --strip-components 1
  for patch in "$here"/patches/*.patch; do
    patch --directory "$source" --strip 1 --input "$patch"
  done
  docker run --rm --network none --platform "linux/${arch#*:}" \
    --volume "$source:/source" --workdir /source \
    gcc:15.3.0 sh -c "make static VERSION=$version >make.log 2>&1 && strip passt || { tail -n 40 make.log && exit 1; }"
  cp "$source/passt" "$here/passt-linux-${arch%%:*}"
done
