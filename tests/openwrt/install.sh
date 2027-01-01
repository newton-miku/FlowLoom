#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Exercise hooks from the package recipe and the built IPKs on a private root.
set -eu
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
trap 'exit 1' HUP INT TERM
for hook in preinst postinst luci; do
    grep -F '${IPKG_INSTROOT:-}' "$1" >/dev/null
    sed -e "s|/var/run/flowloom|$T/run|g" \
        -e "s|/etc/config/flowloom.settings|$T/settings|g" \
        -e "s|/etc/init.d/rpcd|$T/rpcd|g" "$1" >"$T/$hook"
    sh -n "$T/$hook"
    shift
done
unset IPKG_INSTROOT PKG_UPGRADE
fresh() { printf 'enabled=0\ninterface=\ndetail_rows=auto\n' >"$T/settings"; }
legacy() { printf 'enabled=0\ninterface=br-lan\n' >"$T/settings"; }
cat >"$T/rpcd" <<'EOF'
#!/bin/sh
echo "$1" >>"$LOG"
case "$1" in
    running) [ "${ONLINE:-1}" = 1 ] ;;
    reload) [ "${RELOAD:-1}" = 1 ] ;;
    *) exit 1 ;;
esac
EOF
chmod +x "$T/rpcd"
export LOG="$T/log"
legacy
for hook in preinst postinst luci; do
    IPKG_INSTROOT="$T/image" PKG_UPGRADE=1 sh "$T/$hook"
done
test ! -e "$T/run" && test ! -e "$LOG"
sh "$T/preinst"
fresh
sh "$T/postinst"
grep -Fx 'interface=' "$T/settings"
grep -Fx 'detail_rows=auto' "$T/settings"
legacy
export PKG_UPGRADE=1
sh "$T/preinst"
fresh
sh "$T/postinst"
grep -Fx 'interface=br-lan' "$T/settings"
grep -Fx 'detail_rows=256' "$T/settings"
test ! -d "$T/run/.legacy-lan" && test ! -d "$T/run/.legacy-rows"
for rows in absent auto 4096; do
    echo 'interface=br-custom' >"$T/settings"
    if [ "$rows" != absent ]; then echo "detail_rows=$rows" >>"$T/settings"; fi
    cp "$T/settings" "$T/original"
    sh "$T/preinst"
    sh "$T/postinst"
    cmp "$T/original" "$T/settings"
done
ONLINE=0 sh "$T/luci"
test "$(cat "$LOG")" = running
sh "$T/luci"
test "$(tail -n 1 "$LOG")" = reload
RELOAD=0 sh "$T/luci" 2>"$T/failure"
grep -F 'failed to reload rpcd' "$T/failure"
echo 'Install hooks preserved old settings, skipped offline roots and reloaded running rpcd'
