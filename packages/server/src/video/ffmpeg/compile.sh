#!/bin/sh
set -eu

cd /build
emconfigure /source/configure \
  --target-os=none --arch=wasm32 --enable-cross-compile \
  --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
  --disable-everything --disable-autodetect --disable-programs --disable-doc --disable-debug \
  --disable-network --disable-pthreads --disable-stripping --disable-runtime-cpudetect \
  --disable-x86asm --disable-inline-asm --disable-avdevice --disable-avfilter --disable-swresample \
  --enable-demuxer=mov,matroska \
  --enable-decoder=h264,hevc,vp8,vp9,mpeg4,mjpeg \
  --enable-parser=h264,hevc,vp8,vp9,mpeg4video,mjpeg \
  --enable-encoder=mjpeg \
  --optflags=-Os --extra-cflags=-msimd128 >configure.log
emmake make -j "$(nproc)" >make.log 2>&1 || { tail -n 40 make.log && exit 1; }
emcc -O3 -msimd128 -Wall -Werror -I. -I/source /here/pictures.c /here/one-thread.c \
  libavformat/libavformat.a libavcodec/libavcodec.a libswscale/libswscale.a libavutil/libavutil.a \
  -sSTANDALONE_WASM --no-entry -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=1GB -sSTACK_SIZE=1MB \
  -o /build/pictures.wasm
