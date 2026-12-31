#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Reproduce a curl timeout without using a network or the real SDK.
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
cp "$(dirname "$0")/fetch_sdk.sh" "$work"
cd "$work"
printf 'abcdefghijklmnopqrstuvwxyz0123456789!' >source
cat >sdk.env <<EOF
sdk=test
base=https://example.invalid
size=37
hash=$(sha256sum source | cut -d' ' -f1)
EOF
cat >curl <<'EOF'
#!/bin/sh
set -eu
while [ "$#" -gt 0 ]; do
    case "$1" in
        --range) range=$2; shift ;;
        -o) out=$2; shift ;;
        -D) headers=$2; shift ;;
    esac
    shift
done
start=${range%-*}
end=${range#*-}
printf '%s\n' "$range" >>trace
if [ "$range" = 7-13 ] && [ ! -e refused ]; then
    touch refused
    printf 'badbody' >"$out"
    printf '200'
    exit 0
fi
printf 'Content-Range: bytes %s/37\r\n' "$range" >"$headers"
printf '206'
if [ "$range" = 0-6 ]; then
    printf 'abc' >"$out"
    exit 28
fi
dd if=source bs=1 skip="$start" count="$((end - start + 1))" 2>/dev/null >"$out"
EOF
chmod +x curl
export PATH="$PWD:$PATH"
printf invalid >sdk
sh fetch_sdk.sh sdk
cmp source sdk
grep -Fxq '3-6' trace
test "$(grep -Fxc '7-13' trace)" -eq 2
mv trace first
sh fetch_sdk.sh sdk
test ! -e trace
# Wrong content of the right size must never replace an existing file.
printf x | dd of=source bs=1 seek=10 conv=notrunc 2>/dev/null
printf previous >sdk
if sh fetch_sdk.sh sdk >corrupt.log 2>&1; then exit 1; fi
grep -Fq 'SDK integrity check failed' corrupt.log
test "$(cat sdk)" = previous
echo 'SDK resume, ignored range, cache hit and corrupt content tests passed'
