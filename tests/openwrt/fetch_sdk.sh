#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Keep partial bytes between attempts. Publish only a complete, verified file.
set -eu
export LC_ALL=C
. "$(dirname "$0")/sdk.env"
out=${1:?usage: sh tests/openwrt/fetch_sdk.sh SDK_ARCHIVE}
mkdir -p "$(dirname "$out")"
verified() {
    [ -f "$1" ] && [ "$(wc -c <"$1")" -eq "$size" ] &&
        printf '%s  %s\n' "$hash" "$1" | sha256sum -c -
}
if verified "$out"; then
    echo 'Reusing verified SDK'
    exit 0
fi
work=$(mktemp -d "$out.parts.XXXXXX")
pids=
trap 'rm -rf "$work"' EXIT
trap 'for pid in $pids; do kill "$pid" 2>/dev/null || :; done; wait; exit 1' HUP INT TERM
parts=6
chunk=$(( (size + parts - 1) / parts ))
fetch_part() {
    part=$1
    start=$((part * chunk))
    end=$((start + chunk - 1))
    [ "$end" -lt "$size" ] || end=$((size - 1))
    file=$work/part.$part
    : >"$file"
    ignored=0
    for attempt in 1 2 3 4 5 6; do
        [ ! -e "$work/no-range" ] || return 0
        offset=$((start + $(wc -c <"$file")))
        echo "SDK part $((part + 1))/$parts, attempt $attempt, bytes $offset-$end"
        : >"$file.new"
        : >"$file.headers"
        # curl --retry would truncate the partial body on each timeout.
        # A 206 with a matching Content-Range lets us resume a short read.
        code=$(curl -fsSL --proto '=https' --connect-timeout 15 --max-time 120 \
            --speed-time 35 --speed-limit 1024 --max-filesize "$((end - offset + 1))" \
            --range "$offset-$end" -D "$file.headers" -o "$file.new" \
            -w '%{http_code}' "$base/$sdk.tar.zst") || :
        # A mirror may consistently ignore Range. Never concatenate a 200
        # body with partial bytes. Let the parent fetch one complete file.
        if [ "$code" = 200 ]; then
            ignored=$((ignored + 1))
            if [ "$ignored" -ge 2 ]; then
                : >"$work/no-range"
                return 0
            fi
        elif [ "$code" = 206 ] && tr -d '\r' <"$file.headers" |
            grep -Eiq "^content-range: *bytes $offset-$end/$size$"; then
            bytes=$(wc -c <"$file.new")
            if [ "$bytes" -gt 0 ] && [ "$bytes" -le "$((end - offset + 1))" ]; then
                cat "$file.new" >>"$file"
                if [ $((offset + bytes)) -eq $((end + 1)) ]; then
                    echo "SDK part $((part + 1))/$parts complete"
                    return 0
                fi
            fi
        fi
        sleep "$attempt"
    done
    echo "SDK download failed in range $start-$end" >&2
    return 1
}
part=0
while [ "$part" -lt "$parts" ]; do
    fetch_part "$part" &
    pids="$pids $!"
    part=$((part + 1))
done
status=0
for pid in $pids; do wait "$pid" || status=1; done
pids=
if [ -f "$work/no-range" ]; then
    echo 'SDK server ignored Range repeatedly, fetching one complete archive'
    code=$(curl -fsSL --proto '=https' --connect-timeout 15 --max-time 450 \
        --speed-time 35 --speed-limit 1024 --max-filesize "$size" \
        -o "$work/archive" -w '%{http_code}' "$base/$sdk.tar.zst")
    [ "$code" = 200 ] || { echo "Unexpected SDK HTTP response $code" >&2; exit 1; }
else
    [ "$status" -eq 0 ] || exit 1
    part=0
    while [ "$part" -lt "$parts" ]; do
        cat "$work/part.$part"
        part=$((part + 1))
    done >"$work/archive"
fi
verified "$work/archive" || { echo 'SDK integrity check failed' >&2; exit 1; }
mv "$work/archive" "$out"
echo "SDK verified ($size bytes)"
