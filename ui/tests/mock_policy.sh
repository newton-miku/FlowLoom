#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
log_call() {
    if [ -n "${MOCK_POLICY_LOG:-}" ]; then printf '%s\n' "$*" >>"$MOCK_POLICY_LOG"; fi
}
log_call "$1 ${2:-}"
case "$1" in
    status)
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
    stop) exit 0 ;;
    *) exit 1 ;;
esac
