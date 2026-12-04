#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
NODEJS_GIT=${NODEJS_GIT:-https://github.com/nodejs/node}
NODEJS_BRANCH=${NODEJS_BRANCH:-v24.22.3}
ANDROID_NDK_HOME=${ANDROID_NDK_HOME:?ANDROID_NDK_HOME is required}
ANDROID_API=${ANDROID_API:-24}

TOOLCHAIN="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
TARGET=aarch64-linux-android$ANDROID_API

export CC="$TOOLCHAIN/$TARGET-clang"
export CXX="$TOOLCHAIN/$TARGET-clang++"
export AR="$TOOLCHAIN/llvm-ar"
export RANLIB="$TOOLCHAIN/llvm-ranlib"
export STRIP="$TOOLCHAIN/llvm-strip"
export LD="$TOOLCHAIN/ld.lld"
export CC_host=/usr/bin/gcc
export CXX_host=/usr/bin/g++
export AR_host=/usr/bin/ar
export RANLIB_host=/usr/bin/ranlib
export LDFLAGS="-Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384"
export GYP_DEFINES="target_arch=arm64 v8_target_arch=arm64 android_target_arch=arm64 host_os=linux OS=android android_ndk_path=$ANDROID_NDK_HOME"

BUILD_DIR="$ROOT_DIR/.build-android-arm64"
NODE_DIR="$BUILD_DIR/node"
OUT_DIR="$ROOT_DIR/release/libnode-android-arm64"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR" "$OUT_DIR"

git clone --depth=1 --branch "$NODEJS_BRANCH" "$NODEJS_GIT" "$NODE_DIR"

cd "$NODE_DIR"
git apply "$ROOT_DIR/patches/v24.22.3/android-getauxval.patch"
git apply "$ROOT_DIR/patches/v24.22.3/android-v8-trap-handler.patch"
./configure \
  --shared \
  --cross-compiling \
  --dest-os=android \
  --dest-cpu=arm64 \
  --with-intl=small-icu \
  --without-inspector \
  --without-node-snapshot \
  --without-node-code-cache \
  --without-npm \
  --without-corepack \
  --openssl-no-asm

make -j"${JOBS:-$(nproc)}"

cp out/Release/libnode.so "$OUT_DIR/libnode.so"
"$STRIP" --strip-unneeded "$OUT_DIR/libnode.so"

printf 'Built %s\n' "$OUT_DIR/libnode.so"
