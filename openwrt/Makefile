# SPDX-License-Identifier: GPL-2.0-only
include $(TOPDIR)/rules.mk
PKG_NAME:=flowloom
PKG_VERSION:=0.1.0
PKG_RELEASE:=1
FLOWLOOM_PACKAGE_DIR:=$(abspath $(dir $(lastword $(MAKEFILE_LIST))))
FLOWLOOM_ROOT:=$(abspath $(FLOWLOOM_PACKAGE_DIR)/..)
include $(INCLUDE_DIR)/package.mk
define Package/flowloom-core
  SECTION:=net
  CATEGORY:=Network
  TITLE:=FlowLoom recognition core
  DEPENDS:=+libc +libbpf +libelf +zlib +rpcd +jsonfilter
endef
define Package/flowloom-core/description
 Bounded application-recognition runtime and observer ABI without policy routing.
endef
define Package/flowloom-policy
  SECTION:=net
  CATEGORY:=Network
  TITLE:=FlowLoom multi-WAN policy control plane
  DEPENDS:=+flowloom-core +nftables +ip-full +iputils-ping
endef
define Package/flowloom-policy/description
 Connection-scoped nftables marks, health probes, and Linux policy-routing integration.
endef
define Build/Compile
	$(TARGET_CC) $(TARGET_CPPFLAGS) $(TARGET_CFLAGS) -D_FILE_OFFSET_BITS=64 -std=c11 -Wall -Wextra -Wpedantic -I$(FLOWLOOM_ROOT)/engine/include -I$(FLOWLOOM_ROOT)/observer \
		$(FLOWLOOM_ROOT)/app/flowloomd.c $(FLOWLOOM_ROOT)/engine/src/flowloom_engine.c \
		$(FLOWLOOM_ROOT)/engine/src/flowloom_fl.c $(FLOWLOOM_ROOT)/engine/src/didx.c \
		$(FLOWLOOM_ROOT)/engine/src/didx_file.c $(TARGET_LDFLAGS) -o $(PKG_BUILD_DIR)/flowloomd
	$(TARGET_CC) $(TARGET_CPPFLAGS) $(TARGET_CFLAGS) -D_FILE_OFFSET_BITS=64 -std=c11 -Wall -Wextra -Wpedantic -I$(FLOWLOOM_ROOT)/observer \
		$(FLOWLOOM_ROOT)/observer/flowloom_observer.c $(TARGET_LDFLAGS) -lbpf -lelf -lz -o $(PKG_BUILD_DIR)/flowloom-observer
	$(TARGET_CC) $(TARGET_CPPFLAGS) $(TARGET_CFLAGS) -D_FILE_OFFSET_BITS=64 -std=c11 -Wall -Wextra -Wpedantic $(FLOWLOOM_ROOT)/policy/flowloom_policy.c $(FLOWLOOM_ROOT)/policy/flowloom_policy_main.c $(TARGET_LDFLAGS) -o $(PKG_BUILD_DIR)/flowloom-policy
	$(TARGET_CC) $(TARGET_CFLAGS) -std=c11 -Wall -Wextra -Wpedantic -I$(FLOWLOOM_ROOT)/engine/include -c $(FLOWLOOM_ROOT)/engine/src/didx.c -o $(PKG_BUILD_DIR)/didx.o
	$(TARGET_CC) $(TARGET_CFLAGS) -std=c11 -Wall -Wextra -Wpedantic -I$(FLOWLOOM_ROOT)/engine/include -c $(FLOWLOOM_ROOT)/engine/src/didx_file.c -o $(PKG_BUILD_DIR)/didx_file.o
	$(TARGET_CC) $(TARGET_CFLAGS) -std=c11 -Wall -Wextra -Wpedantic -I$(FLOWLOOM_ROOT)/engine/include -c $(FLOWLOOM_ROOT)/engine/src/flowloom_engine.c -o $(PKG_BUILD_DIR)/flowloom_engine.o
	$(TARGET_CC) $(TARGET_CFLAGS) -std=c11 -Wall -Wextra -Wpedantic -I$(FLOWLOOM_ROOT)/engine/include -c $(FLOWLOOM_ROOT)/engine/src/flowloom_fl.c -o $(PKG_BUILD_DIR)/flowloom_fl.o
	$(TARGET_AR) rcs $(PKG_BUILD_DIR)/libflowloom-engine.a $(PKG_BUILD_DIR)/didx.o $(PKG_BUILD_DIR)/didx_file.o $(PKG_BUILD_DIR)/flowloom_engine.o $(PKG_BUILD_DIR)/flowloom_fl.o
endef
define Package/flowloom-core/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/usr/lib/flowloom $(1)/usr/include/flowloom $(1)/usr/share/flowloom $(1)/etc/init.d $(1)/etc/config $(1)/usr/libexec/rpcd $(1)/usr/share/rpcd/acl.d
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/flowloomd $(1)/usr/sbin/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/flowloom-observer $(1)/usr/sbin/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/etc/init.d/flowloom $(1)/etc/init.d/
	$(INSTALL_CONF) $(FLOWLOOM_PACKAGE_DIR)/root/etc/config/flowloom.settings $(1)/etc/config/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/usr/libexec/rpcd/flowloom $(1)/usr/libexec/rpcd/
	$(INSTALL_DATA) $(FLOWLOOM_PACKAGE_DIR)/root/usr/share/rpcd/acl.d/luci-app-flowloom.json $(1)/usr/share/rpcd/acl.d/
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/libflowloom-engine.a $(1)/usr/lib/flowloom/
	$(INSTALL_DATA) $(FLOWLOOM_ROOT)/observer/observe.bpf.c $(1)/usr/lib/flowloom/
	[ ! -f $(FLOWLOOM_ROOT)/observer/observe.bpf.o ] || $(INSTALL_DATA) $(FLOWLOOM_ROOT)/observer/observe.bpf.o $(1)/usr/lib/flowloom/
	$(INSTALL_DATA) $(FLOWLOOM_ROOT)/observer/abi.h $(1)/usr/lib/flowloom/
	$(INSTALL_DATA) $(FLOWLOOM_ROOT)/observer/event_abi.h $(1)/usr/lib/flowloom/
	$(INSTALL_DATA) $(FLOWLOOM_ROOT)/engine/build/services.flr $(1)/usr/share/flowloom/
	$(CP) $(FLOWLOOM_ROOT)/engine/include/*.h $(1)/usr/include/flowloom/
endef
define Package/flowloom-policy/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/etc/init.d $(1)/etc/config
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/flowloom-policy $(1)/usr/sbin/
	$(INSTALL_BIN) $(FLOWLOOM_PACKAGE_DIR)/root/etc/init.d/flowloom-policy $(1)/etc/init.d/flowloom-policy
	$(INSTALL_CONF) $(FLOWLOOM_PACKAGE_DIR)/root/etc/config/flowloom.policy $(1)/etc/config/flowloom.policy
endef
$(eval $(call BuildPackage,flowloom-core))
$(eval $(call BuildPackage,flowloom-policy))
