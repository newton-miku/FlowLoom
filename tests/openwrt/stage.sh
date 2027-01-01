#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Run the actual package recipes using a minimal SDK make harness. The tools
# target the host, so this can exercise the staged binaries without emulation.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
trap 'exit 1' HUP INT TERM
mkdir -p "$T/include" "$T/package"
ln -s "$ROOT/openwrt" "$T/package/flowloom"
cat >"$T/rules.mk" <<'EOF'
INCLUDE_DIR:=$(TOPDIR)/include
TARGET_CC:=cc
TARGET_AR:=ar
TARGET_CFLAGS:=-O2 -Werror
STAGING_DIR_HOST:=$(TOPDIR)/host
INSTALL_DIR:=install -d
INSTALL_CONF:=install -m0600
INSTALL_BIN:=install -m0755
INSTALL_DATA:=install -m0644
CP:=cp -a
EOF
cat >"$T/include/package.mk" <<'EOF'
define BuildPackage
  PACKAGES+=$(1)
endef
EOF
cat >"$T/test.mk" <<'EOF'
include $(TOPDIR)/package/flowloom/Makefile
stage:
	test "$(sort $(PACKAGES))" = "flowloom-core flowloom-policy luci-app-flowloom"
	$(Build/Prepare)
	$(Build/Compile)
	$(call Build/InstallDev,$(PKG_BUILD_DIR)/dev)
	$(call Package/flowloom-core/install,$(PKG_BUILD_DIR)/core)
	$(if $(CONFIG_PACKAGE_flowloom-policy),$(call Package/flowloom-policy/install,$(PKG_BUILD_DIR)/policy))
	$(call Package/luci-app-flowloom/install,$(PKG_BUILD_DIR)/ui)
	$(file >$(TOPDIR)/prerm,$(Package/flowloom-policy/prerm))
	$(file >$(TOPDIR)/preinst,$(Package/flowloom-core/preinst))
	$(file >$(TOPDIR)/postinst,$(Package/flowloom-core/postinst))
	$(file >$(TOPDIR)/luci-postinst,$(Package/luci-app-flowloom/postinst))
EOF
stage() {
    make --no-print-directory -C "$T" -f test.mk TOPDIR="$T" PKG_BUILD_DIR="$T/$1" \
        CONFIG_BIG_ENDIAN="$2" CONFIG_PACKAGE_flowloom-policy="$3" \
        BPF_CLANG="${BPF_CLANG:-/usr/bin/clang}" BPF_STRIP="${BPF_STRIP:-/usr/bin/llvm-strip}" stage
    object=$T/$1/core/usr/lib/flowloom/observe.bpf.o
    readelf -h "$object" >"$T/elf"
    grep -q "${1} endian" "$T/elf"
    readelf -SW "$object" >"$T/sections"
    for section in '.BTF ' '.BTF.ext ' '.maps ' 'tcx/ingress ' 'tcx/egress '; do
        grep -F "$section" "$T/sections" >/dev/null
    done
    if grep -F '.debug_info ' "$T/sections"; then exit 1; fi
}
export LC_ALL=C
stage little '' m
sh "$ROOT/tests/openwrt/prerm.sh" <"$T/prerm"
sh "$ROOT/tests/openwrt/install.sh" "$T/preinst" "$T/postinst" "$T/luci-postinst"
stage big y ''
[ ! -e "$T/big/flowloom-policy" ]
cd "$T/little"
for exe in core/usr/sbin/flowloomd core/usr/sbin/flowloom-observer core/usr/sbin/flowloom-wan core/etc/init.d/flowloom \
        core/usr/libexec/flowloom/interfaces core/usr/libexec/flowloom/rules core/etc/init.d/flowloom-rules \
        policy/usr/sbin/flowloom-policy policy/etc/init.d/flowloom-policy \
        policy/usr/libexec/flowloom/monitor ui/usr/libexec/rpcd/flowloom ui/usr/libexec/flowloom/devices; do
    test -x "$exe"
done
for data in dev/usr/lib/libflowloom-engine.a dev/usr/include/flowloom/flowloom_engine.h core/usr/share/flowloom/rules.pub \
        policy/usr/share/luci/menu.d/flowloom-policy.json \
        ui/www/luci-static/resources/flowloom/icons.js ui/www/luci-static/resources/flowloom/identity.js \
        ui/www/luci-static/resources/flowloom/page.js ui/www/luci-static/resources/flowloom/model.js \
        ui/usr/share/rpcd/acl.d/luci-app-flowloom.json ui/usr/share/luci/menu.d/luci-app-flowloom.json; do
    test -s "$data"
done
for page in dashboard services unknown rules capture routes; do
    test -s "ui/www/luci-static/resources/view/flowloom/$page.js"
done
[ ! -e ui/usr/share/luci/menu.d/flowloom-policy.json ]
[ ! -e "$T/big/ui/usr/share/luci/menu.d/flowloom-policy.json" ]
[ ! -e core/usr/sbin/flowloom-policy ]
[ ! -e core/usr/libexec/rpcd/flowloom ]
[ ! -e core/usr/include ]
[ ! -e policy/etc/flowloom-policy.autostart ]
for pkg in core policy ui; do
    (cd "$pkg" && find . -type f -print)
done | sort | uniq -d >duplicates
if [ -s duplicates ]; then cat duplicates >&2; exit 1; fi
cmp core/usr/share/flowloom/services.flr "$ROOT/engine/build/services.flr"
core/usr/sbin/flowloomd --input "$ROOT/app/tests/final.ndjson" --state-dir "$T/state" \
    --rules core/usr/share/flowloom/services.flr
grep -q '"count":[1-9]' "$T/state/status.json"
core/usr/sbin/flowloom-wan --status "$T/state" | grep -q '"running":false'
policy/usr/sbin/flowloom-policy check policy/etc/config/flowloom.policy
ui/usr/libexec/rpcd/flowloom list | python3 -c 'import sys,json; assert "configure" in json.load(sys.stdin)'
echo 'Package staging passed for both BPF byte orders with optional policy on and off'
