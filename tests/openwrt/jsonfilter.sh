#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Test the rpcd plugin with OpenWrt's executable without installing IPKs or
# changing host libraries. Run on a Linux x86_64 runner with musl installed.
set -eu
umask 077
PATH=/usr/bin:/bin
export PATH
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
RELEASE=https://downloads.openwrt.org/releases/24.10.5
BASE=$RELEASE/packages/x86_64/base
TARGET=$RELEASE/targets/x86/64/packages
LOADER=/lib/ld-musl-x86_64.so.1
[ "$(uname -m)" = x86_64 ] && [ -x "$LOADER" ] || {
    echo "This test requires an x86_64 musl loader at $LOADER" >&2
    exit 1
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
mkdir "$work/bin" "$work/root"

# Offline guests can supply a local directory. Both paths check the same
# SHA-256 values from the release's base and target Packages indexes.
extract_ipk() {
    base=$1
    name=$2
    digest=$3
    if [ -n "${FLOWLOOM_TEST_IPK_DIR:-}" ]; then
        cp "$FLOWLOOM_TEST_IPK_DIR/$name" "$work/package.ipk"
    else
        curl --fail --silent --show-error --location --proto '=https' \
            --retry 4 --retry-all-errors --connect-timeout 15 --max-time 60 \
            --output "$work/package.ipk" "$base/$name"
    fi
    printf '%s  %s\n' "$digest" "$work/package.ipk" | sha256sum -c - >/dev/null
    tar -xzOf "$work/package.ipk" ./data.tar.gz >"$work/data.tar.gz"
    tar -xzf "$work/data.tar.gz" -C "$work/root"
    printf 'Verified %s\n' "$name"
}

extract_ipk "$BASE" jsonfilter_2025.04.18~8a86fb78-r1_x86_64.ipk \
    57beef1acd71b6ba696d0a8d006cadf822d3684a96927071bb2b4e54305cc6ad
extract_ipk "$BASE" usign_2020.05.23~f1f65026-r1_x86_64.ipk \
    c6ede6241936ceecc261ef0f9497512f0a3d6fc3e3642b249a589ddd7a73517f
extract_ipk "$BASE" libjson-c5_0.18-r1_x86_64.ipk \
    f2d69c8ddc3d86c87b640d40dc3f8180a826c58c347e04c8c68204f9df5685f3
extract_ipk "$BASE" libubox20240329_2025.07.23~49056d17-r1_x86_64.ipk \
    2129f92e30b38ae6d74618fbf5fddd0ea910d4c5b9d38f07004765dcd8019162

# OpenWrt treats libgcc as essential. All three ELFs above require it even
# though their package metadata omits libgcc from the dependency list.
extract_ipk "$TARGET" libgcc1_13.3.0-r4_x86_64.ipk \
    e98b89b07da213c7c242c62e206abffd0559701ef89846ca5bb5244bb8d2b007

cat >"$work/bin/jsonfilter" <<'EOF'
#!/bin/sh
set -eu
root=$FLOWLOOM_TEST_JSONFILTER_ROOT
exec /lib/ld-musl-x86_64.so.1 --library-path "$root/lib:$root/usr/lib" \
    "$root/usr/bin/jsonfilter" "$@"
EOF
chmod 700 "$work/bin/jsonfilter"
export FLOWLOOM_TEST_JSONFILTER_ROOT="$work/root"
export FLOWLOOM_TEST_REAL_JSONFILTER=1
export PATH="$work/bin:$PATH"
[ "$(command -v jsonfilter)" = "$work/bin/jsonfilter" ]
# Fail with loader diagnostics before the backend suppresses parsing errors.
[ "$(printf '%s' '{"enabled":true}' | jsonfilter -e '@.enabled')" = true ]
python3 "$ROOT/ui/tests/rpc_backend_run.py"
sh "$ROOT/tests/openwrt/rules.sh"

# Check the actual public release independently of the updater test doubles.
# The management job receives only the same public verification key as an IPK.
cat >"$work/bin/usign" <<'EOF'
#!/bin/sh
set -eu
root=$FLOWLOOM_TEST_JSONFILTER_ROOT
exec /lib/ld-musl-x86_64.so.1 --library-path "$root/lib:$root/usr/lib" \
    "$root/usr/bin/usign" "$@"
EOF
chmod 700 "$work/bin/usign"
make -C "$ROOT/app" all
python3 -B "$ROOT/tools/publish_rules.py" --verify --usign "$work/bin/usign"
# A fresh test key exercises the publishing path without release credentials.
# The resulting bundle is valid only under the temporary public key.
usign -G -s "$work/key" -p "$work/key.pub" -c "FlowLoom test key"
publish_test() {
    python3 -B "$ROOT/tools/publish_rules.py" --output "$work/stage" --public "$work/key.pub" "$@"
}
release="$ROOT/rulesets/stable"
image=$(awk '{print $6}' "$release/manifest").flr
publish_test --secret "$work/key" "$release/$image"
cat "$work/stage/manifest" "$work/stage/manifest.sig" "$work/stage/$image" >"$work/expected.flb"
cmp "$work/expected.flb" "$work/stage/flowloom.flb"
printf 'x' >>"$work/stage/flowloom.flb"
if publish_test --verify; then echo "Trailing bundle data accepted" >&2; exit 1; fi
publish_test --bundle-only
cmp "$work/expected.flb" "$work/stage/flowloom.flb"
cp "$release/manifest.sig" "$work/stage/manifest.sig"
if publish_test --bundle-only; then echo "Untrusted signature repacked" >&2; exit 1; fi
cmp "$work/expected.flb" "$work/stage/flowloom.flb"
python3 -B -S "$ROOT/engine/tools/update_rules.py" --flr "$work/latest.flr" --json "$work/latest.json"
sum=$(sha256sum <"$work/latest.flr")
cmp "$ROOT/rulesets/stable/${sum%% *}.flr" "$work/latest.flr"
test "${sum%% *}" = "$(awk '{print $6}' "$ROOT/rulesets/stable/manifest")"
python3 -B "$ROOT/app/tests/catalog_replay.py" "$ROOT/app/flowloomd" "$work/latest.flr" "$work/latest.json"
