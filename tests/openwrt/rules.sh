#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Exercise transaction boundaries with OpenWrt jsonfilter. Signing and HTTPS
# are test doubles. No real procd service, network or signing key is used.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
trap 'exit 1' HUP INT TERM
export FLOWLOOM_RUNDIR="$t/run" FLOWLOOM_RULES_DIR="$t/store" FLOWLOOM_SHARE="$t/base" \
    FLOWLOOM_CORE_BIN="$t/bin/core" FLOWLOOM_CORE_INIT="$t/bin/init" \
    FLOWLOOM_RULES_INIT="$t/bin/timer" PATH="$t/bin:$PATH" TEST="$t"
mkdir "$t/bin" "$t/base" "$t/store" "$t/input"
cp "$ROOT/openwrt/root/usr/libexec/flowloom/rules" "$t/bin/rules"
echo 2 >"$t/base/services.flr"
echo 'builtin 0 0 -' >"$t/store/state"
echo mock >"$t/base/rules.pub"
echo 3 >"$t/input/image"
digest=$(sha256sum <"$t/input/image")
digest=${digest%% *}
mv "$t/input/image" "$t/input/$digest.flr"
echo "FLOWLOOM-FLR1 3 128 2 5 $digest" >"$t/input/manifest"
cp "$t/input/manifest" "$t/input/manifest.sig"
cat >"$t/bin/core" <<'EOF'
#!/bin/sh
[ "$1" = --check-rules ] || exit 1
read -r version <"$2"
if [ "$2" = "$TEST/base/services.flr" ] && [ -f "$TEST/commit-state" ]; then
    # Complete a concurrent install after status has read the old selection.
    mv "$TEST/commit-state" "$TEST/store/state"
    mv "$TEST/commit-job" "$TEST/run/rules-job"
fi
catalogue_size() {
    if [ "$1" -ge 14 ]; then echo 4
    elif [ "$1" -ge 10 ]; then echo 3
    else echo 2
    fi
}
services=$(catalogue_size "$version")
if [ "${3:-}" = --compatible-with ]; then
    [ "$services" = "$(catalogue_size "$(cat "$4")")" ] || exit 1
fi
printf '{"valid":true,"version":%s,"bytes":128,"services":%s,"count":5}\n' "$version" "$services"
EOF
cat >"$t/bin/usign" <<'EOF'
#!/bin/sh
[ "$1 $2 $3 $5 $7" = "-V -q -p -m -x" ] || exit 1
# Existing network fixtures copy the manifest. Offline bundles have a
# separate two-line signature fixture, also bound to the manifest.
cmp -s "$6" "$8" && exit 0
sha=$(sha256sum <"$6") || exit 1
printf 'untrusted comment: %s\n%099d=\n' "${sha%% *}" 0 | cmp -s - "$8"
EOF
cat >"$t/bin/curl" <<'EOF'
#!/bin/sh
set -eu
[ "$1" = -q ]
for value do
    if [ "${previous:-}" = --output ]; then out=$value; fi
    previous=$value
done
case "$previous" in
    https://raw.githubusercontent.com/newton-miku/FlowLoom/main/rulesets/catalog-19/*) ;;
    *) exit 1 ;;
esac
touch "$TEST/contacted"
case "$previous" in *.flr) touch "$TEST/downloaded" ;; esac
cp "$TEST/input/${previous##*/}" "$out"
echo 200
EOF
cat >"$t/bin/fsync" <<'EOF'
#!/bin/sh
[ -e "$1" ] || exit 1
if [ "$1" = "$TEST/store/state.new" ] && [ -e "$TEST/fail-write" ]; then exit 1; fi
EOF
cat >"$t/bin/timer" <<'EOF'
#!/bin/sh
case "$1" in
    enable) exit 0 ;;
    start) [ ! -f "$TEST/no-timer" ] && touch "$TEST/timer" ;;
    running) test -e "$TEST/timer" ;;
    stop) rm -f "$TEST/timer" ;;
esac
EOF
echo '#!/bin/sh' >"$t/bin/init"
echo '[ "$*" = "running daemon" ] && [ ! -f "$TEST/offline" ]' >>"$t/bin/init"
cat >"$t/bin/ubus" <<'EOF'
#!/bin/sh
if [ "$5 $6" = "service list" ]; then
    [ -e "$TEST/unreachable" ] && exit 1
    if [ -f "$TEST/disabled" ]; then echo '{"flowloom":{}}'; else echo '{}'; fi
    exit 0
fi
[ "$4 $5" = "service signal" ] || exit 1
if [ -e "$TEST/fail-signal" ]; then rm "$TEST/fail-signal"; exit 1; fi
read -r v <"$TEST/run/active.flr"
g=$(jsonfilter -e '@.rules.generation' <"$TEST/run/status.json")
printf '{"rules":{"version":%s,"generation":%s,"reload_error":""}}\n' "$v" "$((g+1))" >"$TEST/run/status.json"
EOF
chmod +x "$t"/bin/*
field() { rules status | jsonfilter -e "@.$1"; }
task() {
    local command=$1 expected=$2
    shift 2
    [ "$(rules "$command" "$@" | jsonfilter -e '@.ok')" = true ]
    # BusyBox flock lacks -w. Wait for the worker without holding its lock.
    wait_left=12
    until flock -n "$t/run/rules.lock" true; do
        [ "$wait_left" -gt 0 ] || exit 1
        wait_left=$((wait_left - 1))
        sleep 1
    done
    [ "$(field result)" = "$expected" ] || { rules status; exit 1; }
}
version() {
    [ "$(field version)" = "$1" ] && [ "$(cat "$t/run/active.flr")" = "$1" ] &&
        [ "$(jsonfilter -e '@.rules.version' <"$t/run/status.json")" = "$1" ]
}
rules prepare
echo '{"rules":{"version":2,"generation":1,"reload_error":""}}' >"$t/run/status.json"
version 2
[ "$(field updated_at)" = 0 ]
rules scheduled
[ ! -e "$t/contacted" ]
touch "$t/no-timer"
task auto_on error
[ "$(field auto)" = false ]
rm "$t/no-timer"
task auto_on success
[ "$(field auto_running)" = true ]
rm "$t/timer"
[ "$(field auto_running)" = false ] && [ "$(field result)" = error ] || exit 1
task auto_off success
[ "$(wc -w <"$t/store/state")" = 5 ] && [ ! -e "$t/contacted" ] || exit 1
task check success
[ "$(field available)" = true ]
version 2
echo changed >"$t/input/manifest.sig"
task apply error
version 2
cp "$t/input/manifest" "$t/input/manifest.sig"
touch "$t/fail-signal"
task apply error
version 2
[ ! -e "$t/fail-signal" ]
touch "$t/fail-write"
task apply error
version 2
rm "$t/fail-write"
[ "$(jsonfilter -e '@.rules.generation' <"$t/run/status.json")" = 4 ]
task apply success
version 3
stamp=$(field updated_at)
[ "$stamp" -gt 0 ]
# A slow status query may straddle both atomic renames. It must not
# report a completed install alongside the previous built-in version.
cp "$t/store/state" "$t/commit-state"
printf 'install success %s installed\n' "$stamp" >"$t/commit-job"
printf 'builtin 0 0 - 0\n' >"$t/store/state"
printf 'install running 0 pending\n' >"$t/run/rules-job"
snapshot=$(rules status)
assert_snapshot() {
    [ "$(printf '%s\n' "$snapshot" | jsonfilter -e "@.$1")" = "$2" ] ||
        { echo "inconsistent status for $1: $snapshot"; exit 1; }
}
assert_snapshot action install
assert_snapshot result success
assert_snapshot source external
assert_snapshot version 3
assert_snapshot updated_at "$stamp"
assert_snapshot busy false
task apply success
[ "$(field updated_at)" = "$stamp" ]
rules prepare
version 3
rm "$t/contacted"
task restore success
[ ! -e "$t/contacted" ]
version 2

# Losing a signature while the daemon is running only changes the verified
# start-up choice. Its active link and mapped image are still external.
task apply success
version 3
rm "$t/store/slot-a/manifest.sig" "$t/contacted"
[ "$(field version)" = 2 ] && [ "$(field result)" = error ] || exit 1
task restore success
version 2
[ "$(readlink "$t/run/active.flr")" = "$t/base/services.flr" ]
[ ! -e "$t/contacted" ]

# Simulate a worker interrupted between a successful reload and committing
# the state file. Even the original built-in link might have been put back.
cp "$t/store/state" "$t/before"
task apply success
version 3
cp "$t/before" "$t/store/state"
ln -sf "$t/base/services.flr" "$t/run/active.flr"
rm "$t/contacted"
touch "$t/fail-signal"
task restore error
[ ! -e "$t/fail-signal" ]
task restore success
version 2
[ ! -e "$t/contacted" ]
[ "$(cut -d ' ' -f 3-4 "$t/store/state")" = "3 $digest" ]

# A failed service query is not proof that the daemon has stopped.
touch "$t/offline" "$t/unreachable"
task restore error
rm "$t/unreachable"
task restore success
version 2
touch "$t/disabled"
rm "$t/run/active.flr"
mkdir "$t/run/active.flr"
task restore error
rmdir "$t/run/active.flr"
task restore success
version 2

# A package upgrade can supersede a valid signed v9 slot with a v10
# catalogue containing new services. The old slot must never be activated
# against that catalogue. A fresh v11 check still has a useful result.
rm "$t/offline" "$t/disabled"
offer() {
    echo "$1" >"$t/input/image"
    digest=$(sha256sum <"$t/input/image")
    digest=${digest%% *}
    mv "$t/input/image" "$t/input/$digest.flr"
    echo "FLOWLOOM-FLR1 $1 128 $2 5 $digest" >"$t/input/manifest"
    cp "$t/input/manifest" "$t/input/manifest.sig"
}
offer 9 2
task apply success
version 9
cp "$t/store/state" "$t/v9-state"
rm "$t/contacted"
echo 10 >"$t/base/services.flr"
rules prepare
echo '{"rules":{"version":10,"generation":1,"reload_error":""}}' >"$t/run/status.json"
version 10
[ "$(field source)" = builtin ] && [ "$(field updated_at)" = 0 ] || exit 1
[ ! -e "$t/contacted" ]
task check error
[ "$(field message)" = '拒绝旧版规则' ]
offer 11 3
echo damaged >"$t/input/manifest.sig"
task check error
[ "$(field message)" = '清单格式或签名无效' ]
cp "$t/input/manifest" "$t/input/manifest.sig"
task check success
[ "$(field available)" = true ] && [ "$(field remote_version)" = 11 ] || exit 1
[ "$(field message)" = '发现可用的新规则' ]
cmp "$t/store/state" "$t/v9-state"
version 10

# Even with an older floor, corrupt files or state remain visible as errors.
old=$t/store/slot-a
echo damaged >"$old/manifest.sig"
[ "$(field result)" = error ]
cp "$old/manifest" "$old/manifest.sig"
echo 8 >"$old/services.flr"
[ "$(field result)" = error ]
echo 9 >"$old/services.flr"
echo broken >"$t/store/state"
[ "$(field result)" = error ]
cp "$t/v9-state" "$t/store/state"
[ "$(field result)" = success ]
task apply success
version 11
[ "$(field source)" = external ] && [ "$(field available)" = false ] || exit 1

# Test each external upgrade with a failed activation, a failed state
# commit and a successful retry. Both failures must preserve the old slot.
upgrade() {
    # Optional arguments identify the built-in revision and service count
    # after a package upgrade. Both stay fixed across a rules-only update.
    builtin_version=${3:-10}
    service_count=${4:-3}
    cp "$t/store/state" "$t/previous-state"
    offer "$2" "$service_count"
    task check success
    [ "$(field remote_version)" = "$2" ] && [ "$(field available)" = true ] || exit 1
    touch "$t/fail-signal"
    task apply error
    version "$1"
    cmp "$t/previous-state" "$t/store/state"
    touch "$t/fail-write"
    task apply error
    rm "$t/fail-write"
    version "$1"
    cmp "$t/previous-state" "$t/store/state"
    task apply success
    version "$2"
    [ "$(field source)" = external ] && [ "$(field available)" = false ] || exit 1
    rules prepare
    version "$2"
    rm "$t/contacted"
    task restore success
    version "$builtin_version"
    [ ! -e "$t/contacted" ] && [ "$(field auto)" = false ] || exit 1
    [ "$(cut -d ' ' -f 3-4 "$t/store/state")" = "$2 $digest" ]

    # The restored built-in keeps the high-water mark. A stale offer
    # must fail, but re-installing the latest release directly must work.
    offer "$1" "$service_count"
    task apply error
    [ "$(field message)" = '拒绝旧版规则' ]
    version "$builtin_version"
    offer "$2" "$service_count"
    task apply success
    version "$2"
}

cp -R "$t/store" "$t/v11-store"
upgrade 11 12
upgrade 12 13
task restore success
version 10

# Boot a separate v11 snapshot to exercise a direct upgrade that skips v12.
mv "$t/store" "$t/v13-store"
mv "$t/v11-store" "$t/store"
rules prepare
echo '{"rules":{"version":11,"generation":1,"reload_error":""}}' >"$t/run/status.json"
version 11
upgrade 11 13

# The expanded service catalogue requires the v14 core. Reject all three
# releases on the old core without downloading an incompatible image.
rm "$t/downloaded"
cp "$t/store/state" "$t/v13-state"
for revision in 15 16 17; do
    offer "$revision" 4
    task check error
    task apply error
    [ "$(field message)" = '应用目录不同，请先升级识别核心' ]
    [ ! -e "$t/downloaded" ]
    cmp "$t/store/state" "$t/v13-state"
    version 13
done
# The package upgrade installs v14 and supersedes the signed v13 slot.
echo 14 >"$t/base/services.flr"
rules prepare
echo '{"rules":{"version":14,"generation":1,"reload_error":""}}' >"$t/run/status.json"
version 14
[ "$(field source)" = builtin ] && [ "$(field updated_at)" = 0 ] || exit 1
[ ! -e "$t/downloaded" ]
cp -R "$t/store" "$t/v14-store"
offer 15 4
task check success
[ "$(field available)" = true ] && [ "$(field remote_version)" = 15 ] || exit 1
task apply success
version 15
rules prepare
version 15
[ "$(field source)" = external ]
rm "$t/contacted"
task restore success
version 14
[ ! -e "$t/contacted" ] && [ "$(field auto)" = false ] || exit 1
[ "$(cut -d ' ' -f 3-4 "$t/store/state")" = "15 $digest" ]
offer 13 3
task apply error
[ "$(field message)" = '拒绝旧版规则' ]
version 14
offer 15 4
task apply success
version 15
cp -R "$t/store" "$t/v15-store"
upgrade 15 16 14 4
upgrade 16 17 14 4

# A client can skip intermediate versions. Restore each saved state before
# testing a new path so the updater's persistent high-water mark stays valid.
for pair in 14-16 14-17 15-17; do
    start=${pair%-*}
    target=${pair#*-}
    mv "$t/store" "$t/finished-$pair"
    cp -R "$t/v$start-store" "$t/store"
    rules prepare
    printf '{"rules":{"version":%s,"generation":1,"reload_error":""}}\n' "$start" >"$t/run/status.json"
    version "$start"
    upgrade "$start" "$target" 14 4
done

# The upload RPC has its own chunk tests. Here hand the complete RAM file
# to the updater just as rpcd does, with no network or signing key.
mv "$t/store" "$t/online-final"
cp -R "$t/v14-store" "$t/store"
rules prepare
echo '{"rules":{"version":14,"generation":1,"reload_error":""}}' >"$t/run/status.json"
version 14
rm -f "$t/contacted"
cp "$t/run/rules-remote" "$t/remote-before"
cp "$t/store/state" "$t/offline-before"
part=$t/run/rules-rpc-upload.part
pkg=$t/run/rules-upload.flb
check=$t/run/rules-upload.check
session=0123456789abcdef0123456789abcdef
other=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bundle() {
    local sha
    # A two-digit version followed by newlines keeps the existing mock
    # daemon readable while exercising the exact signed payload size.
    awk -v rev="$1" 'BEGIN { printf "%s",rev; for (i=2;i<128;i++) print "" }' >"$t/image"
    sha=$(sha256sum <"$t/image")
    flr_hash=${sha%% *}
    printf 'FLOWLOOM-FLR1 %s 128 %s %s %s\n' "$1" "${2:-4}" "${3:-5}" "$flr_hash" >"$t/bundle-manifest"
    sha=$(sha256sum <"$t/bundle-manifest")
    printf 'untrusted comment: %s\n%099d=\n' "${sha%% *}" 0 >"$t/sig"
    cat "$t/bundle-manifest" "$t/sig" "$t/image" >"$part"
    size=$(wc -c <"$part")
}
denied() {
    [ "$(rules "$@" | jsonfilter -e '@.ok')" = false ] || exit 1
}
cleared() {
    [ ! -e "$pkg" ] && [ ! -e "$check" ] && [ ! -e "$t/run/rules-tmp" ] || exit 1
}
precheck() {
    bundle 17
    task upload success "$session" "$size"
    [ ! -e "$part" ] && [ -f "$pkg" ] && [ -f "$check" ] || exit 1
    [ "$(field upload.session)" = "$session" ] && [ "$(field action)" = upload ] || exit 1
    [ "$(field upload.version)" = 17 ] && [ "$(field upload.services)" = 4 ] || exit 1
    [ "$(field upload.count)" = 5 ] && [ "$(field upload.bytes)" = 128 ] || exit 1
    [ "$(field upload.sha256)" = "$flr_hash" ] && [ "$(field upload.expires_at)" -gt "$(date +%s)" ] || exit 1
    [ "$(field upload.left)" -gt 0 ] && [ "$(field upload.left)" -le 300 ] || exit 1
    cmp "$t/store/state" "$t/offline-before"
    cmp "$t/run/rules-remote" "$t/remote-before"
    version 14
}
[ "$(field upload_supported)" = true ]
bundle 17
denied upload
denied upload x "$size"
denied upload "$session" 0
denied upload "$session" 1049345
denied upload "$session" "$((size-1))"
denied upload "$session" "$((size+1))"
denied install "$session" "$size"
(
    exec 7>>"$t/run/rules.lock"
    flock -n 7
    denied upload "$session" "$size"
    [ -s "$part" ]
)
# Reject a malformed header, a forged signature and a tampered payload.
sed '2s/^untrusted/untrustEd/' "$part" >"$t/bad"
mv "$t/bad" "$part"
task upload error "$session" "$size"
cleared
bundle 17
sed '3s/^0/1/' "$part" >"$t/bad"
mv "$t/bad" "$part"
task upload error "$session" "$size"
[ "$(field message)" = '清单格式或签名无效' ]
cleared
bundle 17
printf x | dd of="$part" bs=1 seek=$((size-1)) conv=notrunc 2>/dev/null
task upload error "$session" "$size"
cleared
bundle 17
printf x >>"$part"
task upload error "$session" "$((size+1))"
cleared
for input in '13 3' '17 3' '17 4 6'; do
    bundle $input
    task upload error "$session" "$size"
    cleared
done
precheck
denied install "$other" "$size"
denied install "$session" "$((size+1))"
[ "$(field upload.session)" = "$session" ]
sed 's/^\([^ ]* [^ ]* \)[0-9]*/\11/' "$check" >"$t/stale"
mv "$t/stale" "$check"
[ "$(field result)" = error ]
denied install "$session" "$size"
cleared
precheck
# Interrupted between writing the preview and reporting success.
printf 'upload running 0 interrupted\n' >"$t/run/rules-job"
[ "$(field result)" = error ]
denied install "$session" "$size"
cleared
cmp "$t/store/state" "$t/offline-before"
precheck
task auto_off success
cleared
denied install "$session" "$size"
precheck
# A second valid but different bundle must not inherit confirmation.
bundle 18
mv "$part" "$pkg"
task install error "$session" "$size"
[ "$(field message)" = '预检后规则包已变化，请重新上传' ]
cleared
precheck
printf x | dd of="$pkg" bs=1 seek=$((size-1)) conv=notrunc 2>/dev/null
task install error "$session" "$size"
cleared
precheck
touch "$t/fail-signal"
task install error "$session" "$size"
cleared
version 14
cmp "$t/store/state" "$t/offline-before"
precheck
task install success "$session" "$size"
[ "$(field action)" = install ]
cleared
denied install "$session" "$size"
rules prepare
version 17
bundle 17
task upload error "$session" "$size"
[ "$(field message)" = '已在使用该版本规则' ]
cleared
task restore success
version 14
bundle 16
task upload error "$session" "$size"
[ "$(field message)" = '拒绝旧版规则' ]
cleared
bundle 17
task upload success "$session" "$size"
task install success "$session" "$size"
version 17
cleared
[ ! -e "$t/contacted" ]
cmp "$t/run/rules-remote" "$t/remote-before"
echo 'OpenWrt rule scheduling, offline uploads, activation, rollback and fallback checks passed'
