# SPDX-License-Identifier: GPL-2.0-only
include $(TOPDIR)/rules.mk

PKG_NAME:=flowloom
PKG_VERSION:=0.1.0
PKG_RELEASE:=1

include $(INCLUDE_DIR)/package.mk
FLOWLOOM_ROOT:=$(CURDIR)/..

define Package/flowloom
  SECTION:=net
  CATEGORY:=Network
  TITLE:=FlowLoom application recognition and multi-WAN policy engine
  DEPENDS:=+nftables +ip-full
endef

define Package/flowloom/description
  Bounded TCX observation, connection-scoped protocol evidence and conntrack-mark multi-WAN policy routing.
endef

define Build/Compile
	$(TARGET_CC) $(TARGET_CFLAGS) -std=c11 -Wall -Wextra -Wpedantic -I$(FLOWLOOM_ROOT)/engine/include \
		$(FLOWLOOM_ROOT)/engine/src/didx.c $(FLOWLOOM_ROOT)/engine/src/flowloom_engine.c \
		-o $(PKG_BUILD_DIR)/flowloom-engine
	$(TARGET_CC) $(TARGET_CFLAGS) -std=c11 -Wall -Wextra -Wpedantic \
		$(FLOWLOOM_ROOT)/policy/flowloom_policy.c $(FLOWLOOM_ROOT)/policy/flowloom_policy_main.c \
		-o $(PKG_BUILD_DIR)/flowloom-policy
endef

define Package/flowloom/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/etc/init.d $(1)/usr/libexec/rpcd $(1)/usr/share/rpcd/acl.d
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/flowloom-engine $(1)/usr/sbin/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/flowloom-policy $(1)/usr/sbin/
	$(INSTALL_BIN) ./root/etc/init.d/flowloom $(1)/etc/init.d/
	$(INSTALL_BIN) ./root/usr/libexec/rpcd/flowloom $(1)/usr/libexec/rpcd/
	$(INSTALL_DATA) ./root/usr/share/rpcd/acl.d/luci-app-flowloom.json $(1)/usr/share/rpcd/acl.d/
endef

$(eval $(call BuildPackage,flowloom))




