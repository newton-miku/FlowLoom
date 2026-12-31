#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
log_call() {
    if [ -n "${MOCK_POLICY_LOG:-}" ]; then printf '%s\n' "$*" >>"$MOCK_POLICY_LOG"; fi
}
log_call "$1 ${2:-}"
if [ -e /proc/self/fd/9 ]; then echo "RPC lock inherited by $1" >&2; exit 1; fi
if [ "${MOCK_POLICY_BUSY_ONCE:-}" = "$1" ] && [ ! -e "$MOCK_POLICY_LOG.busy" ]; then
    : >"$MOCK_POLICY_LOG.busy"
    echo 'flowloom-policy: policy lock unavailable or another operation in progress' >&2
    exit 1
fi
case "$1" in
    status)
        [ "${MOCK_POLICY_STATUS_FAIL:-0}" != 1 ] || exit 1
        if [ "${MOCK_POLICY_ACTIVE:-1}" = 0 ]; then
            printf '{"active": false,"lines":[]}\n'
        else
            printf '{"active": true,"lines":[{"id":1,"dev":"wan0","health":"up","tx_bytes":"10","rx_bytes":"20"}]}\n'
        fi ;;
    plan)
        cat "$2" >"$MOCK_POLICY_SNAPSHOT"
        printf 'lan br-lan 192.0.2.0/24\nwans 1 groups 1 rules 0 services 0\ndefault main mask 0x0F000000\n' ;;
    check) [ "${MOCK_POLICY_CHECK_FAIL:-0}" != 1 ] ;;
    apply) [ "${MOCK_POLICY_APPLY_FAIL:-0}" != 1 ] ;;
    reload) [ "${MOCK_POLICY_RELOAD_FAIL:-0}" != 1 ] ;;
    stop) [ "$#" = 1 ] && [ "${MOCK_POLICY_STOP_FAIL:-0}" != 1 ] ;;
    *) exit 1 ;;
esac
