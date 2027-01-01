FROM rust:1.101.0-slim-trixie AS build
ARG VERSION=0.4.2
ARG CHECKSUM=a819859b7196db7ee76e75debca0c18f05f4f252342a37763f7c8ee25abb62ad
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends clang curl esbuild g++ libclang-dev libopus-dev libx264-dev libyuv-dev make pkg-config > /dev/null
WORKDIR /build
RUN curl -fsSLo voxl.crate "https://static.crates.io/crates/voxl-server/voxl-server-$VERSION.crate" \
  && echo "$CHECKSUM  voxl.crate" | sha256sum --check --quiet \
  && tar -xzf voxl.crate && mv "voxl-server-$VERSION" voxl
WORKDIR /build/voxl
RUN mkdir .cargo && cargo vendor --locked --quiet > .cargo/config.toml
RUN cargo build --release --locked --offline --no-default-features && strip target/release/voxl
RUN tar --exclude=./target --sort=name --mtime=@0 --owner=0 --group=0 -czf /build/source.tar.gz .

FROM scratch
COPY --from=build /build/voxl/target/release/voxl /lumkin-voxl
COPY --from=build /build/source.tar.gz /lumkin-voxl-source.tar.gz
