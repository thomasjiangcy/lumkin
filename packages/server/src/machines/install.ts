import { Context, Effect } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { publicUrl } from "#login/public-url.ts";
import { version } from "#version.ts";
import { builds } from "./builds.ts";

export const Releases = Context.Reference<string>("lumkin/Releases", {
  defaultValue: () => "https://github.com/thomasjiangcy/lumkin/releases",
});

const choices = builds
  .map(
    ({ file, runsOn }) =>
      `    ${runsOn.map((name) => `"${name}"`).join(" | ")}) build="${file}" ;;`,
  )
  .join("\n");

export const script = (release: string, address: string) => `#!/bin/sh
set -eu

fail() {
  echo "$1" >&2
  exit 1
}

add() {
  [ -n "\${1:-}" ] || fail "Copy the whole command from Lumkin, with the code at the end."

  case "$(uname -s) $(uname -m)" in
${choices}
    *) fail "Lumkin has no build for $(uname -s) on $(uname -m) yet." ;;
  esac

  lumkin="$HOME/.local/bin/lumkin"

  if [ "$("$lumkin" version 2>/dev/null || true)" != "${version}" ]; then
    download=$(mktemp -d)
    trap 'rm -rf "$download"' EXIT
    echo "Downloading Lumkin ${version}…" >&2
    if ! curl -fL --progress-bar -o "$download/$build" "${release}/$build" ||
      ! curl -fsSL -o "$download/SHA256SUMS" "${release}/SHA256SUMS"; then
      fail "Couldn't download Lumkin ${version}."
    fi
    grep " $build\\$" "$download/SHA256SUMS" > "$download/expected" ||
      fail "Lumkin ${version} doesn't list a checksum for $build."
    (
      cd "$download"
      if command -v sha256sum > /dev/null; then
        sha256sum -c expected
      else
        shasum -a 256 -c expected
      fi
    ) > /dev/null || fail "The download doesn't match its checksum, so it wasn't installed."
    chmod +x "$download/$build"
    mkdir -p "$HOME/.local/bin"
    mv "$download/$build" "$lumkin"
    rm -rf "$download"
    trap - EXIT
  fi

  "$lumkin" node join "${address}" "$1" < /dev/null
  "$lumkin" node install < /dev/null || exec "$lumkin" node < /dev/null
}

add "$@"
`;

const install = Effect.gen(function* () {
  const { origin } = yield* publicUrl;
  const releases = yield* Releases;

  return HttpServerResponse.text(script(`${releases}/download/v${version}`, origin), {
    contentType: "text/plain; charset=utf-8",
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
});

export const InstallRoute = HttpRouter.add("GET", "/join", install);
