#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
run=$(dirname "$0")/build_log.sh
if sh "$run" "$work" sh -c 'echo "ERROR: missing dependency" >&2; exit 2' >"$work/output" 2>&1; then
    echo 'Failed command passed through log filter' >&2
    exit 1
fi
grep -Fq 'ERROR: missing dependency' "$work/output"
test ! -e "$work/build.ok"
# An output failure can arrive after the compiler exits successfully.
mkdir "$work/bin"
cat >"$work/bin/awk" <<'EOF'
#!/bin/sh
cat >/dev/null
exit 2
EOF
chmod +x "$work/bin/awk"
if PATH="$work/bin:$PATH" sh "$run" "$work" echo success; then exit 1; fi
test ! -e "$work/build.ok"
sh "$run" "$work" sh -c '
    echo compiler-output
    echo "/sandbox/app/flowloomd.c:10:5: warning: sample"
    echo "time: package/flowloom/compile"
' >"$work/output"
grep -Fq 'warning: sample' "$work/output"
grep -Fqx 'time: package/flowloom/compile' "$work/output"
grep -Fqx compiler-output "$work/build.log"
if grep -Fq compiler-output "$work/output"; then exit 1; fi
test -f "$work/build.ok"
if sh "$run" "$work" false; then exit 1; fi
echo 'SDK progress, full log and failure propagation passed'
