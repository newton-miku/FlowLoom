#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Local builds run both phases. CI keeps the SDK in a dedicated runner temp
# directory so compilation and QEMU/package verification have separate logs.
set -eu
export LC_ALL=C
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
. "$ROOT/tests/openwrt/sdk.env"
[ "$(uname -sm)" = "Linux x86_64" ] && [ "$(id -u)" -ne 0 ] || {
    echo "The OpenWrt SDK requires an unprivileged Linux x86_64 build user" >&2
    exit 1
}
empty_dir() {
    mkdir -p "$1"
    [ -z "$(ls -A "$1")" ] || { echo "Expected an empty directory at $1" >&2; exit 1; }
    (cd "$1" && pwd)
}
case "$#:${1-}" in
    2:--build) work=$(empty_dir "$2") ;;
    3:--verify) work=$(cd "$2" && pwd); OUT=$(empty_dir "$3") ;;
    1:--build|1:--verify) echo 'Missing SDK work directory' >&2; exit 2 ;;
    1:*)
        OUT=$(empty_dir "$1")
        work=$(mktemp -d)
        trap 'rm -rf "$work"' EXIT
        trap 'exit 1' HUP INT TERM
        ;;
    *) echo 'usage: sh tests/openwrt/sdk.sh EMPTY_OUTPUT_DIR' >&2; exit 2 ;;
esac

verify_packages() {
    cd "$work/$sdk"
    test -f "$work/build.ok"
    python3 -B "$ROOT/tests/openwrt/check_ipk.py" "$PWD" "$OUT"
    {
        echo "SDK=$sdk"
        echo "SDK_SHA256=$hash"
        echo "OPENWRT_BASE_REVISION=d9c5716d1d"
        commit=$(git -C "$ROOT" rev-parse --verify HEAD)
        echo "SOURCE_COMMIT=$commit"
        cat feeds.conf
    } >"$OUT/BUILDINFO"
    (cd "$OUT" && sha256sum ./*.ipk BUILDINFO >SHA256SUMS && sha256sum -c SHA256SUMS)
}
if [ "$1" = --verify ]; then
    verify_packages
    exit 0
fi

archive=${FLOWLOOM_SDK_ARCHIVE:-$work/$sdk.tar.zst}
if [ -z "${FLOWLOOM_SDK_ARCHIVE:-}" ]; then
    sh "$ROOT/tests/openwrt/fetch_sdk.sh" "$archive"
fi
echo "Checking and extracting $sdk"
printf '%s  %s\n' "$hash" "$archive" | sha256sum -c -
tar --zstd -xf "$archive" -C "$work"
cd "$work/$sdk"

# The SDK ships the toolchain and the kernel. Target package sources (even
# libbpf) come from feeds. Use the release revision and feeds.buildinfo.
mkdir -p feeds
: > feeds.conf
feed() {
    name=$1 repo=$2 revision=$3
    url="https://github.com/openwrt/$repo.git"
    printf 'src-git %s %s^%s\n' "$name" "$url" "$revision" >> feeds.conf
    dir="feeds/$name"
    git init -q "$dir"
    git -C "$dir" remote add origin "$url"
    for attempt in 1 2 3; do
        if git -C "$dir" fetch -q --depth=1 --no-tags origin "$revision"; then break; fi
        [ "$attempt" -lt 3 ] || return 1
        sleep "$attempt"
    done
    git -C "$dir" checkout -q --detach FETCH_HEAD
    test "$(git -C "$dir" rev-parse HEAD)" = "$revision"
    echo "$name $revision"
}
feed base openwrt d9c5716d1d75e652d57b42a514b20145a24eee18
feed packages packages 953b6d47b4e9f0ad3c39547c6d3f9a828f10e206
feed luci luci d88390be4ec9722cb427fee03368fc8c8582627d
./scripts/feeds update -i
./scripts/feeds install libbpf nftables ip-full iputils-ping luci-base rpcd jsonfilter flock
ln -s "$ROOT/openwrt" package/flowloom
cat >.config <<'EOF'
# CONFIG_ALL is not set
# CONFIG_ALL_KMODS is not set
# CONFIG_ALL_NONSHARED is not set
# CONFIG_SIGNED_PACKAGES is not set
CONFIG_PACKAGE_flowloom-core=m
CONFIG_PACKAGE_flowloom-policy=m
CONFIG_PACKAGE_luci-app-flowloom=m
EOF
make defconfig
for pkg in flowloom-core flowloom-policy luci-app-flowloom libbpf ip-full iputils-ping \
           luci-base rpcd jsonfilter flock; do
    grep -E "^CONFIG_PACKAGE_$pkg=[ym]$" .config || {
        echo "Missing SDK dependency or package: $pkg" >&2
        exit 1
    }
done
grep -E '^CONFIG_PACKAGE_nftables-(nojson|json)=[ym]$' .config
# Keep the dependency checks enabled. Only the three FlowLoom IPKs are
# exported. Package sources, staging files and any SDK keys stay in the VM.
# Keep a complete log for diagnostics, while emitting package timings as make
# advances. A success marker preserves make's status across the POSIX pipe.
echo 'Compiling FlowLoom and dependencies'
(make -j"${JOBS:-3}" package/flowloom/compile V=s \
    BPF_CLANG=/usr/bin/clang BPF_STRIP=/usr/bin/llvm-strip &&
    touch "$work/build.ok") 2>&1 | awk -v log="$work/build.log" '
    { print > log }
    /^time: |^ERROR: |^WARNING: / { print; fflush() }
'
if [ ! -f "$work/build.ok" ]; then
    grep -Ei '(error:|Error [1-9]|ERROR:|failed to build|missing dependencies|not found|no rule to make|unable to download)' \
        "$work/build.log" | tail -n 60 >&2
    tail -n 100 "$work/build.log" >&2
    exit 1
fi
if [ "$1" != --build ]; then
    verify_packages
fi
