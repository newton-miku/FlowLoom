# SPDX-License-Identifier: GPL-2.0-only
# Resolve the package symlink before including files that change MAKEFILE_LIST.
FLOWLOOM_PACKAGE_DIR:=$(realpath $(dir $(lastword $(MAKEFILE_LIST))))
FLOWLOOM_ROOT:=$(realpath $(FLOWLOOM_PACKAGE_DIR)/..)
include $(TOPDIR)/rules.mk

PKG_NAME:=flowloom
PKG_VERSION:=0.1.0
PKG_RELEASE:=19
PKG_LICENSE:=GPL-2.0-only
PKG_FILE_DEPENDS:=$(FLOWLOOM_ROOT)/app/flowloomd.c $(FLOWLOOM_ROOT)/app/flowloom_wan.c $(wildcard $(FLOWLOOM_ROOT)/app/*.h) \
	$(FLOWLOOM_ROOT)/engine/src $(FLOWLOOM_ROOT)/engine/include \
	$(FLOWLOOM_ROOT)/engine/build/services.flr \
	$(wildcard $(FLOWLOOM_ROOT)/observer/*.[ch] $(FLOWLOOM_ROOT)/policy/*.[ch]) \
	$(FLOWLOOM_ROOT)/ui/htdocs $(FLOWLOOM_ROOT)/ui/root $(FLOWLOOM_PACKAGE_DIR)/root
PKG_CONFIG_DEPENDS:=CONFIG_PACKAGE_flowloom-policy

include $(INCLUDE_DIR)/package.mk

# This BPF source uses no kernel headers or CO-RE. Use the SDK LLVM tools
# when present, otherwise host clang/llvm-strip with the BPF target enabled.
FLOWLOOM_LLVM:=$(firstword $(wildcard $(STAGING_DIR_HOST)/llvm-bpf/bin/clang $(TOPDIR)/llvm-bpf/bin/clang))
BPF_CLANG?=$(if $(FLOWLOOM_LLVM),$(FLOWLOOM_LLVM),clang)
BPF_STRIP?=$(if $(FLOWLOOM_LLVM),$(dir $(FLOWLOOM_LLVM))llvm-strip,llvm-strip)
FLOWLOOM_BPF_TARGET:=bpf$(if $(CONFIG_BIG_ENDIAN),eb,el)
FLOWLOOM_CFLAGS=$(TARGET_CPPFLAGS) $(TARGET_CFLAGS) -D_FILE_OFFSET_BITS=64 -std=c11 \
	-ffile-prefix-map=$(FLOWLOOM_ROOT)=. \
	-Wall -Wextra -I$(FLOWLOOM_ROOT)/engine/include -I$(FLOWLOOM_ROOT)/observer

define Package/flowloom-core
  SOURCE:=package/flowloom
  SECTION:=net
  CATEGORY:=Network
  TITLE:=FlowLoom recognition core
  DEPENDS:=+libbpf +jsonfilter +usign
endef

define Package/flowloom-core/description
 Bounded Linux TCX observer, recognition daemon and public rule catalogue.
 Requires a kernel with BPF syscall, TCX and ring buffer support.
endef

define Package/flowloom-core/conffiles
/etc/config/flowloom.settings
endef

# An untouched old conffile can be replaced by opkg before postinst. Preserve
# the legacy 256-row limit and explicit br-lan without copying private settings.
define Package/flowloom-core/preinst
#!/bin/sh
[ -z "$${IPKG_INSTROOT:-}" ] || exit 0
state=/var/run/flowloom
[ ! -L "$$state" ] || exit 1
rmdir "$$state/.legacy-rows" "$$state/.legacy-lan" 2>/dev/null || :
if [ "$${PKG_UPGRADE:-0}" = 1 ]; then
	umask 077
	if ! grep -qs '^detail_rows=' /etc/config/flowloom.settings; then
		mkdir -p "$$state/.legacy-rows" || exit 1
	fi
	if grep -qs '^interface=br-lan$$' /etc/config/flowloom.settings; then
		mkdir -p "$$state/.legacy-lan" || exit 1
	fi
fi
endef

define Package/flowloom-core/postinst
#!/bin/sh
[ -z "$${IPKG_INSTROOT:-}" ] || exit 0
settings=/etc/config/flowloom.settings
if [ "$${PKG_UPGRADE:-0}" = 1 ] && rmdir /var/run/flowloom/.legacy-lan 2>/dev/null &&
   grep -qs '^interface=$$' "$$settings"; then
	[ ! -L "$$settings" ] && sed -i 's/^interface=$$/interface=br-lan/' "$$settings" || exit 1
fi
if [ "$${PKG_UPGRADE:-0}" = 1 ] && rmdir /var/run/flowloom/.legacy-rows 2>/dev/null &&
   grep -qs '^detail_rows=auto$$' "$$settings"; then
	[ ! -L "$$settings" ] && sed -i 's/^detail_rows=auto$$/detail_rows=256/' "$$settings" || exit 1
fi
endef

define Package/flowloom-policy
  SOURCE:=package/flowloom
  SECTION:=net
  CATEGORY:=Network
  TITLE:=FlowLoom optional multi-WAN policy
  DEPENDS:=+flowloom-core +nftables +ip-full +iputils-ping +jsonfilter +flock
endef

define Package/flowloom-policy/description
 Optional connection marks and WAN health monitoring. Inactive on installation.
endef

define Package/flowloom-policy/conffiles
/etc/config/flowloom.policy
endef

# OpenWrt's default_prerm returns the package hook's exit code and ignores
# the later init stop result. Propagate failed cleanup before losing the
# controller. Never touch host networking during offline image construction.
define Package/flowloom-policy/prerm
#!/bin/sh
if [ -z "$${IPKG_INSTROOT:-}" ] && [ -e /var/run/flowloom-policy/state ]; then
    /etc/init.d/flowloom-policy stop || exit 1
fi
endef

define Package/luci-app-flowloom
  SOURCE:=package/flowloom
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=LuCI interface for FlowLoom
  DEPENDS:=+flowloom-core +luci-base +rpcd +jsonfilter
endef

# rpcd discovers executable objects on startup or reload. LuCI cache
# invalidation alone leaves the old ubus schema until the next boot.
define Package/luci-app-flowloom/postinst
#!/bin/sh
if [ -z "$${IPKG_INSTROOT:-}" ] && [ -x /etc/init.d/rpcd ] && /etc/init.d/rpcd running; then
	/etc/init.d/rpcd reload || echo 'FlowLoom: failed to reload rpcd, check ubus list flowloom' >&2
fi
endef

define Build/Prepare
	$(INSTALL_DIR) $(PKG_BUILD_DIR)
endef

define Build/Compile
	$(foreach unit,didx didx_file flowloom_engine flowloom_fl, \
		$(TARGET_CC) $(FLOWLOOM_CFLAGS) -c $(FLOWLOOM_ROOT)/engine/src/$(unit).c -o $(PKG_BUILD_DIR)/$(unit).o &&) \
		$(TARGET_AR) rcs $(PKG_BUILD_DIR)/libflowloom-engine.a $(foreach unit,didx didx_file flowloom_engine flowloom_fl,$(PKG_BUILD_DIR)/$(unit).o)
	$(TARGET_CC) $(FLOWLOOM_CFLAGS) $(FLOWLOOM_ROOT)/app/flowloomd.c \
		$(PKG_BUILD_DIR)/libflowloom-engine.a $(TARGET_LDFLAGS) -o $(PKG_BUILD_DIR)/flowloomd
	$(TARGET_CC) $(FLOWLOOM_CFLAGS) $(FLOWLOOM_ROOT)/app/flowloom_wan.c \
		$(TARGET_LDFLAGS) -o $(PKG_BUILD_DIR)/flowloom-wan
	$(TARGET_CC) $(FLOWLOOM_CFLAGS) $(FLOWLOOM_ROOT)/observer/flowloom_observer.c \
		$(TARGET_LDFLAGS) -lbpf -o $(PKG_BUILD_DIR)/flowloom-observer
	$(BPF_CLANG) -O2 -g -target $(FLOWLOOM_BPF_TARGET) -ffreestanding -fno-stack-protector \
		-nostdinc -fdebug-prefix-map=$(FLOWLOOM_ROOT)=. -fdebug-compilation-dir=. \
		-c $(FLOWLOOM_ROOT)/observer/observe.bpf.c -o $(PKG_BUILD_DIR)/observe.bpf.o
	$(BPF_STRIP) --strip-debug $(PKG_BUILD_DIR)/observe.bpf.o
	$(if $(CONFIG_PACKAGE_flowloom-policy),$(TARGET_CC) $(FLOWLOOM_CFLAGS) \
		$(FLOWLOOM_ROOT)/policy/flowloom_policy.c $(FLOWLOOM_ROOT)/policy/flowloom_policy_main.c \
		$(TARGET_LDFLAGS) -o $(PKG_BUILD_DIR)/flowloom-policy)
endef

# Keep headers and the development archive off the router.
define Build/InstallDev
	$(INSTALL_DIR) $(1)/usr/include/flowloom $(1)/usr/lib
	$(INSTALL_DATA) $(addprefix $(FLOWLOOM_ROOT)/engine/include/,didx.h didx_file.h flowloom_engine.h flowloom_fl.h) $(1)/usr/include/flowloom/
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/libflowloom-engine.a $(1)/usr/lib/
endef

define Package/flowloom-core/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/usr/lib/flowloom $(1)/usr/share/flowloom $(1)/etc/init.d $(1)/etc/config
	$(INSTALL_DIR) $(1)/usr/libexec/flowloom
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/usr/libexec/flowloom/interfaces $(1)/usr/libexec/flowloom/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/usr/libexec/flowloom/rules $(1)/usr/libexec/flowloom/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/flowloomd $(PKG_BUILD_DIR)/flowloom-observer $(PKG_BUILD_DIR)/flowloom-wan $(1)/usr/sbin/
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/observe.bpf.o $(1)/usr/lib/flowloom/
	$(INSTALL_DATA) $(FLOWLOOM_ROOT)/engine/build/services.flr $(1)/usr/share/flowloom/
	$(INSTALL_DATA) $(FLOWLOOM_PACKAGE_DIR)/root/usr/share/flowloom/rules.pub $(1)/usr/share/flowloom/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/etc/init.d/flowloom $(1)/etc/init.d/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/etc/init.d/flowloom-rules $(1)/etc/init.d/
	$(INSTALL_CONF) $(FLOWLOOM_PACKAGE_DIR)/root/etc/config/flowloom.settings $(1)/etc/config/
endef

define Package/flowloom-policy/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/usr/libexec/flowloom $(1)/etc/init.d $(1)/etc/config
	# Install a separate menu fragment so adding/removing this optional package
	# invalidates LuCI's menu file list even when the UI was installed first.
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) $(FLOWLOOM_PACKAGE_DIR)/root/usr/share/luci/menu.d/flowloom-policy.json $(1)/usr/share/luci/menu.d/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/flowloom-policy $(1)/usr/sbin/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/usr/libexec/flowloom/monitor $(1)/usr/libexec/flowloom/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/etc/init.d/flowloom-policy $(1)/etc/init.d/
	$(INSTALL_CONF) $(FLOWLOOM_PACKAGE_DIR)/root/etc/config/flowloom.policy $(1)/etc/config/
endef

define Package/luci-app-flowloom/install
	# Vendor originals are installed separately on an administrator's router.
	test ! -e "$(FLOWLOOM_ROOT)/ui/htdocs/luci-static/resources/flowloom/logos"
	test ! -L "$(FLOWLOOM_ROOT)/ui/htdocs/luci-static/resources/flowloom/logos"
	$(INSTALL_DIR) $(1)/www $(1)/usr/libexec/rpcd $(1)/usr/libexec/flowloom
	$(CP) $(FLOWLOOM_ROOT)/ui/htdocs/. $(1)/www/
	$(CP) $(FLOWLOOM_ROOT)/ui/root/. $(1)/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/usr/libexec/rpcd/flowloom $(1)/usr/libexec/rpcd/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/usr/libexec/flowloom/devices $(1)/usr/libexec/flowloom/
endef

$(eval $(call BuildPackage,flowloom-core))
$(eval $(call BuildPackage,flowloom-policy))
$(eval $(call BuildPackage,luci-app-flowloom))
