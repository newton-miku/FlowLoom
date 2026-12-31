#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
set -eu
work=${1:?usage: sh build_log.sh WORK_DIR COMMAND ...}
shift
[ "$#" -gt 0 ] && [ ! -e "$work/build.ok" ] || exit 2
# Keep a complete log for diagnostics, while emitting package timings as make
# advances. A success marker preserves make's status across the POSIX pipe.
echo 'Compiling FlowLoom and dependencies'
("$@" &&
    touch "$work/build.ok") 2>&1 | awk -v build_log="$work/build.log" '
    { print > build_log }
    /^time: |^ERROR: |^WARNING: / { print; fflush() }
'
if [ ! -f "$work/build.ok" ]; then
    grep -Ei '(error:|Error [1-9]|ERROR:|failed to build|missing dependencies|not found|no rule to make|unable to download)' \
        "$work/build.log" | tail -n 60 >&2
    tail -n 100 "$work/build.log" >&2
    exit 1
fi
