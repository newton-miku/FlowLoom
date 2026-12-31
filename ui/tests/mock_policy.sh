#!/bin/sh
log_call() { [ -n "${MOCK_POLICY_LOG:-}" ] && printf '%s\n' "$*" >>"$MOCK_POLICY_LOG"; }
case "$1" in
  status) log_call "status ${2:-}"; if [ "${MOCK_POLICY_ACTIVE:-1}" = 0 ]; then printf '{"active":false,"lines":[]}\n'; else printf '{"active":true,"lines":[{"id":1,"dev":"wan0","health":"up","tx_bytes":"10","rx_bytes":"20"}]}\n'; fi ;;
  plan) log_call "plan ${2:-}"; [ -r "${2:-}" ] && [ -n "${MOCK_POLICY_LOG:-}" ] && cat "$2" >>"$MOCK_POLICY_LOG"; printf 'lan br-lan 192.0.2.0/24\nwans 1 groups 1 rules 0 services 0\ndefault main mask 0x0F000000\n' ;;
  check) exit 0 ;;
  apply) log_call "apply ${2:-}"; exit 0 ;;
  reload) log_call "reload ${2:-}"; [ "${MOCK_POLICY_RELOAD_FAIL:-0}" = 1 ] && exit 1; exit 0 ;;
  stop) log_call "stop ${2:-}"; exit 0 ;;
  *) exit 1 ;;
esac
