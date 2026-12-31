#!/usr/bin/env bash
# 编译 Rust Android 原生库（libmain.so）并复制到 Gradle jniLibs。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

find_ndk() {
  if [[ -n "${ANDROID_NDK_HOME:-}" && -d "$ANDROID_NDK_HOME" ]]; then echo "$ANDROID_NDK_HOME"; return; fi
  if [[ -n "${ANDROID_NDK_ROOT:-}" && -d "$ANDROID_NDK_ROOT" ]]; then echo "$ANDROID_NDK_ROOT"; return; fi
  for base in "${ANDROID_HOME:-}" "$HOME/android-sdk" "$HOME/toolchains/sdk" "/opt/android-sdk"; do
    if [[ -n "$base" && -d "$base/ndk" ]]; then
      ls -d "$base"/ndk/* 2>/dev/null | sort -V | tail -1
      return
    fi
  done
}

NDK="$(find_ndk || true)"
if [[ -z "$NDK" || ! -d "$NDK" ]]; then
  echo "未找到 Android NDK（设置 ANDROID_NDK_HOME 后重试）" >&2
  exit 1
fi

TC="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"
API="${ANDROID_MIN_SDK:-24}"
CLANG="$TC/aarch64-linux-android${API}-clang"
if [[ ! -x "$CLANG" ]]; then
  echo "NDK clang 不存在: $CLANG" >&2
  exit 1
fi

export PATH="$HOME/.cargo/bin:$PATH"
export CC_aarch64_linux_android="$CLANG"
export CXX_aarch64_linux_android="$TC/aarch64-linux-android${API}-clang++"
export AR_aarch64_linux_android="$TC/llvm-ar"
export RANLIB_aarch64_linux_android="$TC/llvm-ranlib"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CLANG"

cargo build --release --target aarch64-linux-android -p bilimusic-android "$@"

OUT="$ROOT/android/app/src/main/jniLibs/arm64-v8a"
mkdir -p "$OUT"
cp "$ROOT/target/aarch64-linux-android/release/libmain.so" "$OUT/libmain.so"
# 去掉 .symtab/.strtab 等调试符号（保留动态符号 android_main / JNI 入口），可省约 4.5 MB。
if [[ -x "$TC/llvm-strip" ]]; then
  "$TC/llvm-strip" --strip-unneeded "$OUT/libmain.so"
fi
ls -lh "$OUT/libmain.so"
