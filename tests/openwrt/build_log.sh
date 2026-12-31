#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
set -eu
work=${1:?usage: sh build_log.sh WORK_DIR COMMAND ...}
shift
[ "$#" -gt 0 ] && [ ! -e "$work/build.ok" ] || exit 2
# Publish build.ok only after make and the log writer have both succeeded.
# The temporary marker carries make's result across a POSIX pipeline.
marker=$(mktemp -d "$work/make.XXXXXX")
trap 'rm -rf "$marker"' EXIT
trap 'exit 1' HUP INT TERM
: >"$work/build.log"
echo 'Compiling FlowLoom and dependencies'
("$@" &&
    touch "$marker/ok") 2>&1 | awk -v build_log="$work/build.log" '
    { print > build_log }
    /^time: |^ERROR: |^WARNING: / { print; fflush() }
    /\.[ch]:[0-9]+:.*(warning|error):/ && /\/(app|engine|observer|policy)\// { print; fflush() }
'
if [ ! -f "$marker/ok" ]; then
    grep -Ei '(error:|Error [1-9]|ERROR:|failed to build|missing dependencies|not found|no rule to make|unable to download)' \
        "$work/build.log" | tail -n 60 >&2
    tail -n 100 "$work/build.log" >&2
    exit 1
fi
mv "$marker/ok" "$work/build.ok"
