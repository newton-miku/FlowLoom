// SPDX-License-Identifier: GPL-2.0-only
(function (scope) {
  'use strict';
  var M = scope.FlowLoomModel || {};
  // Only the standalone demo needs to draw its own navigation.
  var tabs = [["overview","仪表盘"],["services","服务与设备"],["unknown","其他 / 未识别"],["rules","规则与诊断"],["capture","采集与隐私"],["routes","线路与分流"]];
  function privatePage(page) { return ['unknown', 'capture', 'routes'].indexOf(page) !== -1; }
  var esc = function (v) { return String(v == null ? "" : v).replace(/[&<>"\x27]/g, function (c) { return {"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","\x27":"&#39;"}[c]; }); };
  var num = function (v) { return v == null || !/^\d+$/.test(String(v)) ? '—' : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  var bytes = M.bytes || function (v) { return v == null ? '—' : String(v); };
  var duration = M.duration || function (v) { return v + ' 秒'; };
  var reason = M.reason || function (v) { return v || '未知原因'; };
  var evidence = M.evidence || function (v) { return v || '未知证据'; };
  var card = function (t, b, c) { return '<section class="fl-card ' + (c || '') + '"><div class="fl-card-title">' + t + '</div>' + b + '</section>'; };
  var pill = function (t, c) { return '<span class="fl-pill ' + (c || '') + '">' + esc(t) + '</span>'; };
  var empty = function (t) { return '<div class="fl-empty">' + esc(t) + '</div>'; };
  var metric = function (l, v, n, c) { return '<div class="fl-metric ' + (c || '') + '"><div class="fl-metric-label">' + esc(l) + '</div><strong>' + v + '</strong><small>' + esc(n || '') + '</small></div>'; };
  var normalize = function (v) { return v && typeof v === 'object' ? v : {}; };
  var asNumber = function (v) {
    var n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  var rate = function (v) { return bytes(v) + '/s'; };
  var percentage = function (value, total) {
    var a = asNumber(value), b = asNumber(total);
    return b > 0 ? Math.max(0, Math.min(100, a * 100 / b)) : 0;
  };
  var trafficValue = function (v) { return v == null ? '—' : bytes(String(v)); };
  var appIcon = function (item, options) {
    return scope.FlowLoomIcons && typeof scope.FlowLoomIcons.app === 'function' ?
      scope.FlowLoomIcons.app(item || {}, options || {}) : '<span class="fl-app-icon generic" aria-hidden="true">?</span>';
  };
  var deviceArt = function (type) {
    var t = String(type || '').toLowerCase();
    if (t.indexOf('手机') >= 0) return '<rect x="7" y="2.5" width="10" height="19" rx="2.4"></rect><path d="M11 18.6h2"></path>';
    if (t.indexOf('平板') >= 0) return '<rect x="4.5" y="3" width="15" height="18" rx="2.2"></rect><path d="M11 18h2"></path>';
    if (t.indexOf('电视') >= 0 || t.indexOf('盒子') >= 0) return '<rect x="3" y="5" width="18" height="12" rx="2"></rect><path d="M8 21h8M12 17v4"></path>';
    if (/笔记本/.test(t)) return '<rect x="4" y="4" width="16" height="12" rx="2"/><path d="M2 19h20"/>';
    if (/游戏/.test(t)) return '<path d="M8 6h8q4 0 5 7l1 4q-1 4-5 0l-2-2H9l-2 2q-4 4-5 0l1-4q1-7 5-7Z"/><path d="M6 11h4M8 9v4M15 12h.1M18 10h.1"/>';
    if (/路由/.test(t)) return '<rect x="2" y="12" width="20" height="7" rx="2"/><path d="M5 12V4m14 8V4M6 15.5h.1M10 15.5h.1"/>';
    if (/打印/.test(t)) return '<path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11h.1"/>';
    if (/摄像/.test(t)) return '<rect x="3" y="3" width="18" height="14" rx="4"/><circle cx="12" cy="10" r="3.5"/><path d="M12 17v4M8 21h8"/>';
    if (/存储/.test(t)) return '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 12h18M7 7h.1M7 16h.1M12 7h5M12 16h5"/>';
    if (/音箱/.test(t)) return '<rect x="5" y="2" width="14" height="20" rx="4"/><circle cx="12" cy="14" r="4"/><path d="M12 6h.1"/>';
    if (/手表/.test(t)) return '<rect x="5" y="5" width="14" height="14" rx="5"/><path d="M9 5V2h6v3M9 19v3h6v-3M12 9v3l2 1"/>';
    if (/智能|iot/.test(t)) return '<path d="M3 11 12 3l9 8v9H3z"/><circle cx="12" cy="14" r="2.5"/>';
    return '<rect x="3" y="4" width="18" height="12" rx="1.8"></rect><path d="M8 20h8M12 16v4"></path>';
  };
  var deviceMeta = function (item) {
    var x = item || {}, identity = scope.FlowLoomIdentity && typeof scope.FlowLoomIdentity.describe === 'function' ?
      scope.FlowLoomIdentity.describe(x) : {};
    // An empty local lookup must not erase a value supplied by the device RPC.
    var merged = Object.assign({}, x);
    Object.keys(identity || {}).forEach(function (key) {
      if (identity[key] != null && identity[key] !== '') merged[key] = identity[key];
    });
    if (scope.FlowLoomIdentity && scope.FlowLoomIdentity.registrant)
      merged.registrant = scope.FlowLoomIdentity.registrant(x);
    merged.brand = merged.brand || x.brand || '';
    merged.type = merged.type || x.type || x.kind || '';
    merged.name = x.alias || x.name || x.hostname || x.ip || x.client || '未知设备';
    return merged;
  };
  var deviceKey = function (item) {
    var x = item || {};
    return String(x.mac || x.client || x.ip || x.key || x.hostname || x.name || 'unknown');
  };
  var detailValue = function (value) { return value == null || value === '' ? '—' : esc(value); };
  var identitySource = function (value) {
    if (value === 'hostname') return '主机名';
    if (value === 'oui') return 'MAC 厂商前缀（OUI）';
    if (value === 'manual') return '手动设置';
    return value;
  };
  var brandTiles = new Map([
    ['小米', ['xiaomi', 'mi']], ['苹果', ['apple', '']], ['华为', ['huawei', '华']],
    ['海尔', ['haier', 'H']], ['美的', ['midea', 'M']], ['联想', ['lenovo', 'L']],
    ['三星', ['samsung', 'S']], ['Yeelight', ['yeelight', 'Y']], ['Aqara', ['aqara', 'A']],
    ['群晖', ['synology', '群']], ['OPPO', ['oppo', 'O']], ['vivo', ['vivo', 'v']],
    ['荣耀', ['honor', 'H']], ['TP-Link', ['tplink', 'tp']]
  ]);
  var deviceIcon = function (item) {
    var x = deviceMeta(item), tile = !x.kind && brandTiles.get(x.brand);
    var typed = /手机|平板|电视|盒子|游戏|电脑|笔记本|智能|路由|IoT|音箱|打印|摄像|存储|手表/i.test(x.type || '');
    var macEnd = /^([\da-f]{2}:){5}[\da-f]{2}$/i.test(x.mac) ? x.mac.slice(-2).toUpperCase() : '';
    var fallback = macEnd || (x.ip && x.ip.split(/[.:]/).pop().slice(-2)) || '?';
    var style = tile ? 'brand-' + tile[0] : typed ? 'typed' : 'fallback';
    var art;
    if (tile && tile[0] === 'xiaomi') {
      art = '<rect x="1" y="1" width="22" height="22" rx="7" fill="white" stroke="none"/>' +
        '<path d="M5.5 17V7.5h6q4 0 4 4V17h-2.2v-5.5q0-2-2-2H7.7V17zm4-5.9h2V17h-2zM17 7.5h2.2V17H17z" stroke="none" fill="#ff6900"/>';
    } else if (tile && tile[0] === 'apple') {
      art = '<path fill="white" stroke="none" d="M12 6q0-4 4.5-5Q16 5.2 12 6ZM20 8q-5 4 0 8c-2.5 6.9-4.7 6.6-7.8 5.1C9 22.5 7 23 4.5 17 1 8 6.7 4.5 12 7q5-2.3 8 1Z"/>';
    } else if (!tile && typed) art = deviceArt(x.type);
    else art = '<text x="12" y="17.5" text-anchor="middle" font-size="15" font-weight="700" stroke="none" fill="currentColor">' + esc(tile ? tile[1] : fallback) + '</text>';
    return '<span class="fl-device-icon ' + style + '" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + art + '</svg></span>';
  };
  var deviceSubtitle = function (x) {
    x = deviceMeta(x);
    var parts = [];
    if (x.brand) parts.push(x.brand);
    if (x.type && x.type !== '未知设备') parts.push(x.type);
    if (x.ips && x.ips.length > 1) parts.push(x.ips.join(' / '));
    else if (x.ip) parts.push(x.ip);
    if (x.private_mac) parts.push('私有地址');
    if (x.link_kind && x.link_kind !== 'unknown') parts.push(x.link_kind === 'wireless' ? '无线' : '有线');
    if (x.iface) parts.push(x.iface);
    return parts.join(' · ') || '设备信息待识别';
  };
  var deviceTitle = function (x) {
    if (!x) return '未知设备';
    x = deviceMeta(x);
    if (x.alias) return x.alias;
    if (x.name && x.name !== x.ip) return x.name;
    if (x.hostname) return x.hostname;
    return x.ip || x.client || '未知设备';
  };
  var linkLabel = function (x) {
    if (x.link_kind === 'wireless') return 'Wi-Fi' + (x.band ? ' ' + x.band + 'G' : '');
    if (x.link_kind === 'wired') return '有线' + (x.iface ? ' · ' + x.iface : '');
    return '';
  };
  var deviceRankSubtitle = function (item) {
    var x = deviceMeta(item);
    return [x.ip !== deviceTitle(x) && x.ip, x.brand, x.type && x.type !== '未知设备' && x.type,
      linkLabel(x), x.private_mac && '私有地址']
      .filter(Boolean).join(' · ') || num(x.flows) + ' 条连接';
  };
  var lease = function (status) {
    var left = status && status.detail_left;
    return Number.isInteger(left) && left >= 0 && left <= 604800 ? left : null;
  };

  function App(root, api, opts) {
    this.root = root; this.api = api || {}; this.opts = opts || {}; this.canWrite = this.opts.canWrite !== false;
    this.page = this.opts.page;
    this.dark = null; this.timer = null; this.active = true;
    this.refreshId = 0; this.detailId = 0; this.detailPending = ''; this.stopRequested = false;
    this.expiryTimer = null; this.confirmTimer = null; this.expires = 0;
    this.deviceInfoAt = 0;
    this.deviceFilter = 'all'; this.deviceSearch = '';
    this.state = { tab: this.page || 'overview', status: {}, records: {}, policy: {}, settings: {}, catalog: {}, deviceInfo: {}, notice: '', loading: true, selectedDeviceKey: '' };
    this.draft = null; this.preview = ''; this.builderValues = {}; this.recordMode = 'all'; this.recordSearch = '';
    if (scope.FlowLoomIcons && typeof scope.FlowLoomIcons.bind === 'function') scope.FlowLoomIcons.bind(root);
    this._bind(); this.render(); this.refresh();
  }
  App.prototype._bind = function () {
    var self = this;
    this.root.classList.add('fl-root');
    this.root.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-fl-tab]');
      if (t && !self.page) {
        self.state.selectedDeviceKey = '';
        self.state.tab = t.getAttribute('data-fl-tab');
        self.state.records = {};
        self.render();
        if (self.state.tab === 'unknown' || self.state.tab === 'capture') self.readDetails();
        return;
      }
      var filter = e.target.closest && e.target.closest('[data-fl-link-filter]');
      if (filter) {
        self.deviceFilter = filter.getAttribute('data-fl-link-filter');
        self.filterDeviceList();
        return;
      }
      var device = e.target.closest && e.target.closest('[data-fl-device]');
      if (device) {
        self.state.selectedDeviceKey = device.getAttribute('data-fl-device') || '';
        self.render();
        return;
      }
      var closeDevice = e.target.closest && e.target.closest('[data-fl-device-close]');
      if (closeDevice || (e.target.matches && e.target.matches('[data-fl-device-dialog]'))) {
        self.closeDevice();
        return;
      }
      var a = e.target.closest && e.target.closest('[data-fl-action]'); if (a) Promise.resolve(self.action(a.getAttribute('data-fl-action'))).catch(function (err) {
        self.state.notice = '操作失败：' + (err.message || err);
        self.render();
      });
    });
    this.root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && self.state.selectedDeviceKey) {
        e.preventDefault();
        self.closeDevice();
        return;
      }
      var target = e.target.closest && e.target.closest('[data-fl-device]');
      if (!target || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      self.state.selectedDeviceKey = target.getAttribute('data-fl-device') || '';
      self.render();
    });
    this.root.addEventListener('input', function (e) {
      if (e.target.matches('[data-fl-route-config]')) {
        self.draft = e.target.value;
        self.preview = '';
        var preview = self.root.querySelector('[data-fl-preview]');
        if (preview) preview.remove();
      }
      if (e.target.matches('[data-fl-p]')) {
        self.builderValues[e.target.getAttribute('data-fl-p')] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      }
      if (e.target.matches('[data-fl-device-search]')) {
        self.deviceSearch = e.target.value;
        self.filterDeviceList();
      }
      if (e.target.matches('[data-fl-record-search]')) { self.recordSearch = e.target.value; self.renderRecordsBody(); }
    });
    this.root.addEventListener('change', function (e) {
      if (e.target.matches('[data-fl-record-mode]')) { self.recordMode = e.target.value; self.renderRecordsBody(); }
    });
  };
  App.prototype.closeDevice = function () {
    var key = this.state.selectedDeviceKey;
    if (!key) return;
    this.state.selectedDeviceKey = '';
    var dialog = this.root.querySelector('[data-fl-device-dialog]');
    if (dialog) {
      if (dialog.open && dialog.close) dialog.close();
      dialog.remove();
    }
    // The original trigger may have been replaced by a periodic refresh.
    this.root.querySelectorAll('[data-fl-device]').forEach(function (row) {
      if (row.getAttribute('data-fl-device') === key) row.focus({ preventScroll: true });
    });
  };
  App.prototype.destroy = function () {
    this.active = false;
    if (this.timer) clearInterval(this.timer);
    if (this.confirmTimer) clearTimeout(this.confirmTimer);
    this.clearRecords();
    this.root.innerHTML = "";
  };
  App.prototype.call = function (name, args) {
    var fn = this.api[name]; if (typeof fn !== 'function') return Promise.resolve({});
    try { return Promise.resolve(fn.apply(this.api, args || [])); } catch (e) { return Promise.reject(e); }
  };
  App.prototype.refresh = function () {
    var self = this;
    if (!this.active) return Promise.resolve();
    if (!this.canWrite && privatePage(this.page)) {
      this.state.loading = false;
      this.render();
      return Promise.resolve();
    }
    var id = ++this.refreshId, detail = this.detailId, tab = this.state.tab;
    var started = Date.now(), status, inventoryChanged;
    var needsCatalog = !this.page || tab === 'overview' || tab === 'services' || tab === 'rules';
    var needsDevices = this.canWrite && (!this.page || tab === 'overview' || tab === 'services');
    var needsSettings = this.canWrite && (!this.page || tab === 'unknown' || tab === 'capture');
    var needsPolicy = this.canWrite && (!this.page || tab === 'routes' || tab === 'capture');
    return this.call('status').then(function (snapshot) {
      if (!self.active || id !== self.refreshId) return;
      status = normalize(snapshot);
      var oldRules = self.state.status.rules, rules = status.rules;
      var cached = self.page && rules && oldRules && oldRules.version === rules.version &&
        oldRules.count === rules.count && (self.state.catalog.services || []).length;
      var currentEpoch = status && status.device_epoch ? String(status.device_epoch) : '';
      inventoryChanged = currentEpoch !== String(self.state.status.device_epoch || '') ||
        status.interface !== self.state.status.interface;
      var cachedDevices = needsDevices && !inventoryChanged && currentEpoch && self.state.deviceInfo &&
        String(self.state.deviceInfo.device_epoch || '') === currentEpoch &&
        started >= self.deviceInfoAt && started - self.deviceInfoAt < 20000;
      return Promise.all([
        needsCatalog && !cached ? self.call('catalog') : self.state.catalog,
        needsSettings ? self.call('settings') : null,
        needsPolicy ? self.call('policy').catch(function () {
          return { error: '无法读取策略状态，请检查策略服务和权限' };
        }) : null,
        needsDevices && currentEpoch && !cachedDevices ? self.call('devices').then(function (info) {
          if (!info || String(info.device_epoch || '') !== currentEpoch ||
              (info.interface && info.interface !== status.interface) || !Array.isArray(info.devices)) return null;
          return { snapshot: info, fetchedAt: Date.now() };
        }).catch(function () { return null; }) : null
      ]);
    }).then(function (a) {
      if (!self.active || id !== self.refreshId) return;
      if (self.detailPending || detail !== self.detailId || self.stopRequested)
        status = Object.assign({}, status, { detail_left: self.state.status.detail_left || 0 });
      if (inventoryChanged) {
        self.state.selectedDeviceKey = '';
        self.state.deviceInfo = {};
      }
      self.state.status = status; self.state.catalog = normalize(a[0]);
      if (needsSettings) self.state.settings = normalize(a[1]);
      // Keep the last valid, same-run inventory on a transient error. A retry
      // on the next poll must not be suppressed by a cache hit or a rejection.
      if (needsDevices && a[3]) {
        self.state.deviceInfo = a[3].snapshot;
        self.deviceInfoAt = a[3].fetchedAt;
      }
      if (needsPolicy) {
        self.state.policy = normalize(a[2]);
        if (typeof self.state.policy.installed === 'boolean') {
          var capabilities = self.state.status.capabilities || {};
          self.state.status.capabilities = Object.assign({}, capabilities, { policy: self.state.policy.installed });
        }
      }
      var first = self.state.loading;
      self.state.loading = false;
      if (self.failed) { self.failed = false; self.state.notice = ''; }
      if (first || self.state.tab === tab) self.render();
      if (!self.timer && self.page !== 'routes') self.timer = setInterval(function () {
        if (typeof document !== 'undefined' && document.hidden) return;
        if (['overview', 'services', 'rules'].indexOf(self.state.tab) >= 0) self.refresh();
        else if (self.state.tab === 'unknown' || (self.state.tab === 'capture' && self.expires)) self.readDetails();
      }, self.page === 'overview' ? 5000 : 15000);
      if (detail === self.detailId && (self.state.tab === 'unknown' || (self.page === 'capture' && lease(status))))
        return self.readDetails(false, null, { status: status, started: started });
    }).catch(function (e) {
      if (!self.active || id !== self.refreshId) return;
      self.failed = true;
      self.state.loading = false; self.state.notice = '读取失败：' + (e.message || e);
      if (detail === self.detailId) self.clearRecords();
      self.render();
    });
  };
  App.prototype.action = function (name) {
    var self = this, s = this.state;
    if (name === 'refresh') return s.tab === 'unknown' && !this.failed ? this.readDetails() : this.refresh();
    if (name === 'theme') {
      this.dark = this.dark == null ? !(scope.matchMedia && scope.matchMedia('(prefers-color-scheme: dark)').matches) : !this.dark;
      this.render(); return;
    }
    if (!this.canWrite || this.failed) return;
    if (this.page) {
      if (name.indexOf('route-') === 0 || name === 'policy-build') {
        if (this.page !== 'routes' || s.policy.installed !== true) return;
      } else if (name.indexOf('export') === 0 ? this.page !== 'unknown' : this.page !== 'capture') return;
    }
    if (name === 'export') return this.readDetails('csv');
    if (name === 'export-ndjson') return this.readDetails('ndjson');
    if (name === 'capture-start' || name === 'capture-stop') return this.setDetail(name === 'capture-start');
    if (name === 'configure') return this.saveSettings();
    if (name === 'policy-build') {
      var f = {}; this.root.querySelectorAll('[data-fl-p]').forEach(function (el) { f[el.getAttribute('data-fl-p')] = el.type === 'checkbox' ? el.checked : el.value; });
      this.builderValues = f; this.preview = '';
      try { this.draft = M.buildPolicy(f); s.notice = '策略文本已生成，请先预览'; this.render(); } catch (e) { s.notice = e.message; this.render(); }
      return;
    }
    if (name === 'route-plan' || name === 'route-apply') {
      var editor = this.root.querySelector('[data-fl-route-config]');
      var config = editor ? editor.value : this.draft;
      if (!config || !config.trim()) { this.preview = ''; s.notice = '请先填写策略配置'; this.render(); return; }
      this.draft = config;
      if (name === 'route-apply' && !window.confirm('确认应用当前策略？已有连接不会被重选。')) return;
      return this.call('route', [name === 'route-plan' ? 'plan' : 'apply', config]).then(function (r) {
        s.notice = r && r.message || (r && r.ok ? '已完成' : '策略操作失败');
        self.preview = r && r.ok === true && name === 'route-plan' && self.draft === config ? r.preview || '' : '';
        // Monitor startup can fail after policy activation. Refresh either way.
        if (name === 'route-apply') return self.refresh();
        self.render();
      });
    }
    if (name === 'route-stop') {
      if (!window.confirm('确认停止 FlowLoom 接管？')) return;
      return this.call('route', ['stop', '']).then(function (r) { s.notice = r && r.message || (r && r.ok ? '已停止' : '停止接管失败'); self.preview = ''; return self.refresh(); });
    }
  };
  App.prototype.clearRecords = function (forgetSearch) {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null; this.expires = 0;
    this.state.records = {};
    if (forgetSearch) {
      this.recordSearch = '';
      var input = this.root.querySelector && this.root.querySelector('[data-fl-record-search]');
      if (input) input.value = '';
    }
    this.state.status = Object.assign({}, this.state.status, { detail_left: 0 });
  };
  App.prototype.paintDetails = function () {
    // Keep the route editor, capture form, search field and cursor in place.
    if (!this.active) return;
    var notice = this.root.querySelector('[data-fl-notice]');
    if (notice) {
      notice.textContent = this.state.notice;
      notice.hidden = !this.state.notice;
    }
    if (this.state.tab === 'unknown') this.renderRecordsBody();
    if (this.state.tab === 'capture') {
      var panel = this.root.querySelector('[data-fl-detail]');
      if (panel) panel.innerHTML = this.detailPanel();
    }
  };
  App.prototype.detailFailure = function (message) {
    this.detailPending = '';
    this.clearRecords(true);
    this.state.notice = message;
    this.paintDetails();
  };
  App.prototype.setDetail = function (start) {
    if (!this.active || !this.canWrite || this.detailPending || (start && !this.state.settings.enabled)) return;
    var self = this, id = ++this.detailId;
    this.detailPending = start ? 'start' : 'stop';
    this.stopRequested = !start;
    this.clearRecords(!start);
    this.state.notice = start ? '正在确认明细开启…' : '正在确认停止并清空明细…';
    this.paintDetails();
    return this.call('detail', [start ? 604800 : 0]).then(function (r) {
      if (!self.active || id !== self.detailId) return;
      if (!r || r.ok !== true) throw new Error(r && r.message || '未接受');
      // The daemon consumes the request on its next one-second tick.
      return self.readDetails(false, 3);
    }).catch(function (e) {
      if (self.active && id === self.detailId) self.detailFailure('明细操作失败：' + (e.message || e));
    });
  };
  App.prototype.readDetails = function (download, retries, initial) {
    if (!this.active || !this.canWrite || (this.detailPending && retries == null)) return;
    var self = this, id = ++this.detailId, started = initial ? initial.started : Date.now();
    var current = function () { return self.active && self.detailId === id; };
    var snapshot = initial ? Promise.resolve(initial.status) : this.call('status');
    return snapshot.then(function (status) {
      if (!current()) return;
      var left = lease(status);
      if (self.detailPending && (left == null || (left > 0) !== (self.detailPending === 'start'))) {
        if (!retries) return self.detailFailure('核心尚未确认明细操作，请检查服务状态并重试。');
        self.confirmTimer = setTimeout(function () {
          self.confirmTimer = null;
          if (current()) self.readDetails(false, retries - 1);
        }, 700);
        return;
      }
      if (left === 0) self.stopRequested = false;
      if (self.detailPending) {
        self.state.notice = left > 0 ? '已开启明细' : '已停止并清空明细';
        self.detailPending = '';
      }
      if (!left || self.stopRequested || !self.state.settings.enabled) {
        self.clearRecords(true);
        if (download) self.state.notice = '无法确认明细仍在采集中，已取消导出。';
        self.paintDetails();
        return;
      }
      var until = started + left * 1000;
      var rows = self.state.tab === 'unknown' ? self.call('records') : Promise.resolve({});
      return rows.then(function (records) {
        if (!current()) return;
        var delay = until - Date.now();
        if (delay <= 0) return self.detailFailure('明细已到期，缓存已清空。');
        self.clearRecords();
        self.state.status.detail_left = Math.ceil(delay / 1000);
        self.expires = until;
        self.expiryTimer = setTimeout(function () {
          ++self.detailId;
          self.detailFailure('明细已到期，缓存已清空。');
        }, delay);
        if (self.state.tab === 'unknown') {
          self.state.records = normalize(records);
          if (download) self.exportRows(download);
        }
        self.paintDetails();
      });
    }).catch(function (e) {
      if (current()) self.detailFailure('无法确认明细状态：' + (e.message || e));
    });
  };
  App.prototype.saveSettings = function () {
    var self = this, q = function (sel) { var x = self.root.querySelector(sel); return x ? x.value : ''; }, c = function (sel) { var x = self.root.querySelector(sel); return !!(x && x.checked); };
    if (this.detailPending) return;
    ++this.detailId;
    this.clearRecords(true);
    this.paintDetails();
    var learn = this.root.querySelector('[data-fl-learning]');
    return this.call('configure', [c('[data-fl-enabled]'), q('[data-fl-interface]') || 'br-lan', q('[data-fl-profile]') || 'small', q('[data-fl-mode]') || 'observe', learn ? learn.checked : !!this.state.settings.learning, c('[data-fl-http]')]).then(function (r) { self.state.notice = r && r.ok === false ? '设置失败：' + (r.message || '') : (r.message || '设置已保存'); return self.refresh(); });
  };
  App.prototype.exportRows = function (format) {
    if (!this.active || !this.canWrite || this.detailPending || this.stopRequested || Date.now() >= this.expires) return;
    var rows = M.matchRecords ? M.matchRecords((this.state.records || {}).rows || [], this.recordMode, this.recordSearch) : ((this.state.records || {}).rows || []);
    if (!rows.length) { this.state.notice = '当前筛选没有可导出的记录。'; return; }
    var extension = format === 'ndjson' ? 'ndjson' : 'csv';
    var mime = extension === 'ndjson' ? 'application/x-ndjson' : 'text/csv';
    var blob = new Blob([M.serialize(rows, extension)], { type: mime + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'flowloom-records.' + extension;
    a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };
  App.prototype.refreshButton = function () {
    return '<button class="fl-icon-button" data-fl-action="refresh" aria-label="刷新" title="刷新">↻</button>';
  };
  App.prototype.heading = function (title, description, actions) {
    return '<div class="fl-section-head"><div><h1>' + esc(title) + '</h1><p>' + esc(description) + '</p></div>' +
      '<div class="fl-actions">' + (actions || '') + (this.page ? this.refreshButton() : '') + '</div></div>';
  };
  App.prototype.link = function (target, label) {
    if (!this.canWrite && privatePage(target)) return '';
    var attr = this.page ? 'href="' + esc(this.opts.url(target)) + '"' : 'data-fl-tab="' + target + '"';
    var tag = this.page ? 'a' : 'button';
    return '<' + tag + ' class="fl-link" ' + attr + '>' + esc(label) + '</' + tag + '>';
  };
  App.prototype.render = function () {
    var self = this, s = this.state.status || {}, readonly = !this.canWrite;
    var policyEnabled = s.capabilities && s.capabilities.policy === true;
    var nav = '', header = '', reason = '';
    if (!this.page) {
      var shown = tabs.filter(function (t) {
        return (!readonly || !privatePage(t[0])) && (t[0] !== 'routes' || policyEnabled);
      });
      if (shown.every(function (t) { return t[0] !== self.state.tab; })) this.state.tab = 'overview';
      nav = '<nav class="fl-tabs" aria-label="演示页面">' + shown.map(function (t) {
        var selected = self.state.tab === t[0];
        return '<button class="fl-tab' + (selected ? ' active' : '') + '" data-fl-tab="' + t[0] + '"' +
          (selected ? ' aria-current="page"' : '') + '>' + t[1] + '</button>';
      }).join('') + '</nav>';
      header = '<header class="fl-header"><div class="fl-brand"><span class="fl-logo">F</span>' +
        esc(this.opts.title || 'FlowLoom') + (this.opts.demo ? pill('离线演示', 'demo') : '') +
        '</div><div class="fl-header-actions"><button class="fl-icon-button" data-fl-action="theme" aria-label="切换主题">◐</button>' +
        this.refreshButton() + '</div></header>';
    } else if (readonly && privatePage(this.page)) {
      reason = '此页面需要应用识别管理权限。';
    } else if (!this.state.loading && this.page === 'routes' && this.state.policy.installed !== true) {
      reason = this.state.policy.error || '未检测到可选分流模块。请安装 flowloom-policy 后刷新。';
    }
    var body;
    if (this.opts.iconOptions) this.opts.iconOptions.firmware = this.state.catalog.firmware_icons === true;
    if (this.state.loading && (!this.page || this.page === 'overview')) body = this.overview(true);
    else if (reason || this.failed) body = (!this.page || this.page === 'overview') ? this.overview(false, true) : empty(reason || '暂时无法读取本机数据。') + this.refreshButton();
    else body = this.renderTab();
    var theme = this.dark == null ? '' : this.dark ? ' fl-dark' : ' fl-force-light';
    var focused = typeof document !== 'undefined' && document.activeElement;
    var restoreSearch = focused && focused.matches && focused.matches('[data-fl-device-search]');
    var cursor = restoreSearch && [focused.selectionStart, focused.selectionEnd];
    var priorDialog = this.state.selectedDeviceKey && this.root.querySelector('[data-fl-device-dialog]');
    var scrollTop = priorDialog ? priorDialog.scrollTop : 0;
    this.root.innerHTML = '<div class="fl-shell' + (this.page ? ' fl-native' : '') + theme + '">' + header + nav +
      '<main class="fl-main"><div class="fl-notice" data-fl-notice role="status"' + (this.state.notice ? '' : ' hidden') + '>' +
      esc(this.state.notice) + '</div>' + body + '</main><div class="fl-footer">FlowLoom 0.1 · 本地快照 · ' +
      (readonly ? '只读会话' : '明细默认关闭') + ' · 快照年龄 ' + esc(duration(s.age)) + '</div></div>';
    if (this.state.tab === 'services' && this.root.querySelector) {
      this.filterDeviceList();
      var search = restoreSearch && this.root.querySelector('[data-fl-device-search]');
      if (search) {
        search.focus({ preventScroll: true });
        search.setSelectionRange(cursor[0], cursor[1]);
      }
    }
    if (this.state.selectedDeviceKey) {
      var dialog = this.root.querySelector('[data-fl-device-dialog]');
      if (dialog) {
        dialog.addEventListener('cancel', function (event) {
          event.preventDefault();
          self.closeDevice();
        });
        // The browser's top layer is independent of transformed LuCI themes.
        if (dialog.showModal) dialog.showModal();
        else {
          dialog.setAttribute('open', '');
          dialog.querySelector('[data-fl-device-close]').focus({ preventScroll: true });
        }
        dialog.scrollTop = scrollTop;
      } else this.state.selectedDeviceKey = '';
    }
    if (this.state.tab === 'routes') {
      this.root.querySelectorAll('[data-fl-p]').forEach(function (el) {
        var key = el.getAttribute('data-fl-p');
        if (!Object.prototype.hasOwnProperty.call(self.builderValues, key)) return;
        if (el.type === 'checkbox') el.checked = self.builderValues[key];
        else el.value = self.builderValues[key];
      });
    }
  };
  App.prototype.renderTab = function () { switch (this.state.tab) { case 'services': return this.services(); case 'unknown': return this.unknown(); case 'routes': return this.routes(); case 'rules': return this.rules(); case 'capture': return this.capture(); default: return this.overview(); } };
  App.prototype.trafficChart = function (s) {
    var points = M.rates ? M.rates(s) : [];
    if (!points.length) return card('实时流量', '<div class="fl-chart-placeholder"><span class="' + (this.state.loading ? 'fl-skeleton' : 'fl-chart-idle') + '"></span><small>' +
      esc(s.online === true ? '等待连续速率数据' : '引擎离线，暂无实时速率') + '</small></div>', 'fl-chart-card');
    var width = 760, height = 212, pad = 24, max = 1;
    points.forEach(function (p) { max = Math.max(max, asNumber(p[1]), asNumber(p[2])); });
    var path = function (column) {
      return points.map(function (p, i) {
        var x = pad + (width - pad * 2) * (i / Math.max(1, points.length - 1));
        var y = height - pad - (height - pad * 2) * asNumber(p[column]) / max;
        return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }).join(' ');
    };
    var grid = [0.25, 0.5, 0.75].map(function (part) {
      var y = (height - pad) - (height - pad * 2) * part;
      return '<line x1="' + pad + '" y1="' + y.toFixed(1) + '" x2="' + (width - pad) +
        '" y2="' + y.toFixed(1) + '" class="fl-chart-grid"></line>';
    }).join('');
    var latest = points[points.length - 1];
    var svg = '<svg class="fl-chart" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="实时上传下载速率">' +
      '<defs><linearGradient id="fl-download-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#3767ee" stop-opacity=".24"></stop><stop offset="1" stop-color="#3767ee" stop-opacity="0"></stop></linearGradient><linearGradient id="fl-upload-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#16b9a3" stop-opacity=".2"></stop><stop offset="1" stop-color="#16b9a3" stop-opacity="0"></stop></linearGradient></defs>' +
      grid + '<path d="' + path(2) + ' L' + (width - pad) + ' ' + (height - pad) + ' L' + pad + ' ' + (height - pad) + ' Z" fill="url(#fl-download-fill)"></path>' +
      '<path d="' + path(1) + ' L' + (width - pad) + ' ' + (height - pad) + ' L' + pad + ' ' + (height - pad) + ' Z" fill="url(#fl-upload-fill)"></path>' +
      '<path d="' + path(2) + '" class="fl-chart-line download"></path><path d="' + path(1) + '" class="fl-chart-line upload"></path>' +
      '</svg>';
    return card('实时流量 <small>最近 ' + num(Math.round((points[0][0] || 0) / 1000)) + ' 秒 · 当前下载 ' + esc(rate(latest[2])) + ' · 上传 ' + esc(rate(latest[1])) + '</small>',
      '<div class="fl-chart-legend"><span class="fl-chart-key download">下载</span><span class="fl-chart-key upload">上传</span><span class="fl-chart-scale">单位 B/s</span></div>' + svg, 'fl-chart-card');
  };
  App.prototype.categoryBars = function (traffic) {
    if (!traffic || !traffic.matched) return card('流量分类', '<div class="fl-donut-layout"><div class="fl-donut"><div class="fl-donut-empty">—</div></div>' + empty('核心还没有提供可核对的应用账目') + '</div>', 'fl-category-card');
    if (traffic.countOnly) return card('流量分类', '<div class="fl-donut-layout"><div class="fl-donut"><div class="fl-donut-empty">—</div></div>' + empty('当前为仅计数模式，不采集应用分类') + '</div>', 'fl-category-card');
    if (!traffic.categories.length) return card('流量分类', '<div class="fl-donut-layout"><div class="fl-donut"><div class="fl-donut-empty">0</div></div>' + empty('暂无已分类流量') + '</div>', 'fl-category-card');
    var colors = ['#3767ee', '#16b9a3', '#f59e0b', '#a855f7', '#ef6474', '#0ea5e9', '#84cc16', '#f97316'];
    var knownItems = traffic.categories.filter(function (x) { return !x.unknown; });
    var unknownItem = traffic.categories.find(function (x) { return x.unknown; });
    var items = knownItems.slice(0, 6);
    if (knownItems.length > 6) {
      var rest = knownItems.slice(6).reduce(function (sum, x) { return sum + x.value; }, typeof BigInt === 'function' ? BigInt(0) : 0);
      items.push({ name: '其他', value: rest, other: true });
    }
    if (unknownItem) items.push(unknownItem);
    var total = traffic.total;
    var radius = 48, circumference = 2 * Math.PI * radius, offset = 0;
    var segments = items.map(function (x, i) {
      var pct = percentage(x.value, total), length = circumference * pct / 100;
      var dash = length.toFixed(2) + ' ' + Math.max(0, circumference - length).toFixed(2);
      var circle = '<circle class="fl-donut-segment" cx="70" cy="70" r="' + radius + '" fill="none" stroke="' + colors[i % colors.length] +
        '" stroke-width="14" stroke-linecap="butt" stroke-dasharray="' + dash + '" stroke-dashoffset="-' + offset.toFixed(2) +
        '" style="--fl-bar:' + colors[i % colors.length] + '"></circle>';
      offset += length;
      return { html: circle, item: x, pct: pct, color: colors[i % colors.length] };
    });
    var svg = '<svg class="fl-donut-svg" viewBox="0 0 140 140" role="img" aria-label="应用类型流量占比"><circle cx="70" cy="70" r="48" fill="none" stroke="var(--fl-line)" stroke-width="14"></circle>' +
      segments.map(function (x) { return x.html; }).join('') + '</svg>';
    var legend = segments.map(function (x) {
      var item = x.item;
      return '<div class="fl-donut-item" title="' + esc(item.name + ' · ' + trafficValue(item.value)) + '"><i style="background:' + x.color + '"></i><span>' + esc(item.name) +
        '</span><b>' + (x.pct > 0 && x.pct < 0.05 ? '&lt;0.1' : x.pct.toFixed(1)) + '%</b><small>' + esc(trafficValue(item.value)) + '</small></div>';
    }).join('');
    return card('流量分类 <small>应用类别占比</small>', '<div class="fl-donut-layout"><div class="fl-donut"><div class="fl-donut-center"><strong>' +
      esc(trafficValue(total)) + '</strong><span>总流量</span></div>' + svg + '</div><div class="fl-donut-legend">' + legend + '</div></div>', 'fl-category-card');
  };
  App.prototype.ranking = function (title, rows, device) {
    var list = Array.isArray(rows) ? rows.slice(0, 5) : [];
    var max = list.length ? asNumber(list[0].value) : 0;
    var body = [];
    for (var i = 0; i < 5; i++) {
      var x = list[i];
      if (!x) {
        body.push('<div class="fl-rank-row fl-rank-placeholder"><span class="fl-rank-index">' + (i + 1) + '</span><span class="fl-rank-placeholder-icon"></span><div class="fl-rank-name"><b></b><small></small><span class="fl-rank-track"></span></div><strong>—<small>—</small></strong></div>');
        continue;
      }
      var pct = max > 0 ? percentage(x.value, max) : 0;
      var name = device ? deviceTitle(x) : (x.name || '未知应用');
      var subtitle = device ? deviceRankSubtitle(x) : ((x.category || '未分类应用') + ' · ' + num(x.flows) + ' 条连接');
      var icon = device ? deviceIcon(x) : appIcon({ id: x.id, name: x.name, category: x.category }, this.opts.iconOptions);
      var selectable = device ? ' data-fl-device="' + esc(deviceKey(x)) + '" role="button" tabindex="0" aria-label="查看设备 ' + esc(name) + ' 详情"' : '';
      var direction = device ? '<span class="fl-rank-direction"><span class="fl-rank-down">↓ ' + esc(trafficValue(x.down)) + '</span><span class="fl-rank-up">↑ ' + esc(trafficValue(x.up)) + '</span></span>' : '<small>↓ ' + esc(trafficValue(x.down)) + '</small>';
      var track = device ? '<span class="fl-rank-track fl-device-track"><i style="width:' + pct.toFixed(2) + '%;--fl-rank-down-share:' + percentage(x.down, x.value).toFixed(2) + '%"></i></span>' : '<span class="fl-rank-track"><i style="width:' + pct.toFixed(2) + '%"></i></span>';
      body.push('<div class="fl-rank-row ' + (device ? 'fl-device-rank fl-device-selectable' : 'fl-app-rank') + '"' + selectable + '><span class="fl-rank-index">' + (i + 1) + '</span>' + icon +
        '<div class="fl-rank-name"><b title="' + esc(name) + '">' + esc(name) + '</b><small title="' + esc(subtitle) + '">' + esc(subtitle) +
        '</small>' + track + '</div><strong><span class="fl-rank-total">' + esc(trafficValue(x.value)) + '</span>' + direction + '</strong></div>');
    }
    var symbol = device ? '<circle cx="10" cy="8" r="4"/><path d="M2 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M17 4a4 4 0 0 1 0 8m2 2a6 6 0 0 1 3 6"/>' :
      '<path d="M4 5v15h17M9 15v-4m5 4V4m5 11V8"/>';
    return card('<span class="fl-rank-title"><svg viewBox="0 0 24 24" aria-hidden="true">' + symbol + '</svg>' +
      title + '</span><small>Top 5 · ' + (device ? '点击设备查看详情' : '按总流量') + '</small>', '<div class="fl-rank-list">' + body.join('') + '</div>', 'fl-rank-card');
  };
  App.prototype.deviceDetail = function (device) {
    if (!device) return '';
    var x = deviceMeta(device), ips = Array.isArray(x.ips) ? x.ips.filter(Boolean) : [];
    if (!ips.length && x.ip) ips = [x.ip];
    var total = x.value != null ? x.value : (x.up != null && x.down != null ? asNumber(x.up) + asNumber(x.down) : null);
    var link = x.link_kind === 'wireless' ? '无线' : x.link_kind === 'wired' ? '有线' : '—';
    var privateAddress = x.private_mac === true || x.private_mac === 1 || x.private_mac === '1' ? '是' : x.private_mac === false || x.private_mac === 0 || x.private_mac === '0' ? '否' : '—';
    var sharedSource = x.identity_source || x.source;
    var name = deviceTitle(x);
    var subtitle = ['设备详情', x.brand, x.type, x.ip !== name && x.ip].filter(Boolean).join(' · ');
    var withUnit = function (value, unit) {
      return value == null || value === '' ? null : String(value) + ' ' + unit;
    };
    var fields = [
      ['主机名', x.hostname], ['品牌', x.brand], ['类型', x.type],
      ['客户端标识', x.clients && x.clients.length ? x.clients.join(' / ') : x.client], ['品牌来源', identitySource(x.brand_source || sharedSource || (x.brand && '设备信息'))],
      ['类型来源', identitySource(x.type_source || sharedSource || (x.type && '设备信息'))],
      ['MAC 地址', x.mac], ['私有地址', privateAddress], ['接入方式', link],
      ['接口', x.iface], ['频段', withUnit(x.band, 'GHz')], ['RSSI', withUnit(x.rssi_dbm, 'dBm')],
      [x.link_kind === 'wireless' ? '下行协商速率' : '协商速率', withUnit(x.link_rate_mbps, 'Mbps')],
      ['上行协商速率', withUnit(x.rx_mbps, 'Mbps')],
      ['MAC 登记厂商', x.private_mac ? '私有地址，未查询' : x.registrant],
      ['IP 地址', ips.join(' / ')]
    ];
    var stats = [
      ['累计上行', x.up], ['累计下行', x.down], ['总流量', total], ['连接数', x.flows]
    ];
    var fieldHtml = fields.map(function (field) {
      return '<div class="fl-device-field"><span>' + esc(field[0]) + '</span><b title="' + detailValue(field[1]) + '">' + detailValue(field[1]) + '</b></div>';
    }).join('');
    var statHtml = stats.map(function (field) {
      return '<div class="fl-device-stat"><span>' + esc(field[0]) + '</span><b>' + esc(field[0] === '连接数' ? num(field[1]) : trafficValue(field[1])) + '</b></div>';
    }).join('');
    return '<dialog class="fl-device-dialog" data-fl-device-dialog aria-label="设备详情">' +
      '<section class="fl-device-detail"><div class="fl-device-detail-head">' + deviceIcon(x) +
      '<div><strong title="' + esc(name) + '">' + esc(name) + '</strong><span title="' + esc(subtitle) + '">' + esc(subtitle) + '</span></div>' +
      '<button type="button" class="fl-icon-button" data-fl-device-close aria-label="关闭设备详情" title="关闭（Esc）" autofocus>×</button></div>' +
      '<div class="fl-device-stats">' + statHtml + '</div><div class="fl-device-fields">' + fieldHtml + '</div></section></dialog>';
  };
  App.prototype.dashboardStatus = function (s, traffic) {
    var st = s.stats || {}, accounted = traffic && traffic.accounted;
    var rows = [
      ['观察接口', s.interface || '—'],
      ['资源档位', s.profile || '—'],
      ['工作模式', s.mode === 'count' ? '仅计数' : '应用观察'],
      ['规则库', (s.rules && s.rules.version != null ? 'v' + s.rules.version : '—') + ' · ' + num(s.rules && s.rules.count) + ' 项'],
      ['接口可见', traffic && traffic.visible ? trafficValue(traffic.visible.total) : trafficValue(asNumber(st.up_bytes) + asNumber(st.down_bytes))],
      ['已计量', accounted ? trafficValue(accounted.total) : '等待账目']
    ];
    return card('运行状态', '<div class="fl-dashboard-status">' + rows.map(function (x) {
      return '<div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></div>';
    }).join('') + '</div>', 'fl-status-card');
  };
  App.prototype.overview = function (skeleton, failed) {
    var s = this.state.status || {}, st = s.stats || {}, r = s.rules || {};
    var traffic = skeleton ? null : (M.traffic ? M.traffic(s, this.state.catalog, undefined, this.state.deviceInfo) : null);
    var accounted = traffic && traffic.matched ? traffic.accounted : null;
    var visible = traffic && traffic.visible;
    var total = accounted ? accounted.total : visible && visible.total;
    var up = accounted ? accounted.up : visible && visible.up;
    var down = accounted ? accounted.down : visible && visible.down;
    var coverage = traffic && traffic.coverage != null ? (traffic.coverage * 100).toFixed(1) + '%' : '—';
    var unknownBytes = traffic && traffic.unknown != null ? trafficValue(traffic.unknown) : '—';
    var live = !skeleton && !failed && s.online === true;
    var mode = live ? (s.mode === 'count' ? '仅计数' : '运行中') : '离线';
    var placeholder = '<span class="fl-skeleton"></span>';
    var metricTotal = skeleton ? placeholder : trafficValue(total);
    var metricDown = skeleton ? placeholder : trafficValue(down);
    var metricUp = skeleton ? placeholder : trafficValue(up);
    var metricCoverage = skeleton ? placeholder : coverage;
    var selectedDevice = !skeleton && traffic && this.state.selectedDeviceKey ?
      (traffic.devices || []).find(function (item) { return deviceKey(item) === this.state.selectedDeviceKey; }, this) : null;
    return this.heading('仪表盘', '仅统计观察接口可见的流量，硬件加速可能绕过观察点。',
      this.link('capture', '采集设置') + pill(mode, live ? 'ok' : 'warn')) +
      '<div class="fl-grid metrics dashboard-metrics">' +
      metric('已计量总流量', metricTotal, accounted ? '已完成连接账目' : '等待核心账目', 'primary') +
      metric('下载', metricDown, '累计接收字节', 'download') +
      metric('上传', metricUp, '累计发送字节', 'upload') +
      metric('识别覆盖率', metricCoverage, '未识别字节 ' + unknownBytes, traffic && traffic.matched ? 'good' : 'attention') + '</div>' +
      '<div class="fl-grid dashboard-grid"><div>' + this.trafficChart(s) + '</div><div>' + this.categoryBars(traffic) + '</div></div>' +
      '<div class="fl-grid dashboard-grid lower"><div>' + this.ranking('设备流量排行', traffic && traffic.devices, true) + '</div><div>' +
      this.ranking('应用流量排行', traffic && traffic.apps) + '</div></div>' +
      (selectedDevice ? this.deviceDetail(selectedDevice) : '') +
      '<div class="fl-grid dashboard-grid support"><div>' + this.dashboardStatus(s, traffic) + '</div><div>' +
      card('连接概况', '<div class="fl-dashboard-counts"><div><b>' + num(st.flows) + '</b><span>已判定连接</span></div><div><b>' + num(st.known) + '</b><span>已识别</span></div><div><b>' + num(st.unknown) + '</b><span>未识别</span></div><div><b>' + num(st.packets) + '</b><span>可见报文</span></div></div>') + '</div><div>' +
      card('识别提示', this.reasons(s.reasons || []), 'fl-reasons-card') + '</div></div>';
  };
  App.prototype.reasons = function (rs) {
    if (!Array.isArray(rs) || !rs.length) return empty('当前没有异常原因');
    return '<ul class="fl-list">' + rs.slice().sort(function (a, b) { return b.flows - a.flows; }).map(function (x) {
      return '<li><span>' + esc(reason(x.reason)) + '</span><b>' + num(x.flows) + '</b></li>';
    }).join('') + '</ul>';
  };
  App.prototype.gaps = function (items) {
    if (!Array.isArray(items) || !items.length) return '';
    return card('缺少证据与无端点规则的细分', this.reasons(items) +
      '<p class="fl-help">这些连接已计入未识别总数。端口只能说明流量去向，不能单独确认应用。关闭明细后仍可查看汇总。</p>');
  };
  App.prototype.capacity = function (s) {
    var st = s.stats, h = s.health;
    if (!st || !h) return '';
    var items = [
      ['采样限额', h.limited], ['内核流表已满', h.table_full],
      ['核心拒收', st.rejected], ['其他观察损失', M.observationLoss(st, h)],
      ['核心流表淘汰', st.evicted], ['采样池已满', st.sample_full]
    ];
    return card('观察容量', '<div class="fl-status-grid">' + items.map(function (item) {
      return '<div><span>' + item[0] + '</span><strong>' + num(item[1]) + '</strong></div>';
    }).join('') + '</div><p class="fl-help fl-summary-note">前四项构成概览中的观察损失事件。流表淘汰和采样池已满单独统计。这些计数无法判断转发是否丢包。</p>');
  };
  App.prototype.filterDeviceList = function () {
    var list = this.root.querySelector('[data-fl-devices]');
    if (!list) return;
    var filter = this.deviceFilter, terms = this.deviceSearch.toLowerCase().trim().split(/\s+/).filter(Boolean);
    var count = 0;
    list.querySelectorAll('[data-fl-link-filter]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-fl-link-filter') === filter));
    });
    list.querySelectorAll('[data-fl-device]').forEach(function (row) {
      var searchable = row.getAttribute('data-fl-keywords');
      row.hidden = (filter !== 'all' && row.getAttribute('data-fl-kind') !== filter) ||
        !terms.every(function (term) { return searchable.includes(term); });
      if (!row.hidden) ++count;
    });
    list.querySelector('[data-fl-no-device]').hidden = count !== 0;
  };
  App.prototype.deviceList = function (devices) {
    var counts = { all: devices.length, wired: 0, wireless: 0, unknown: 0 };
    var body = devices.map(function (device) {
      var x = deviceMeta(device), name = deviceTitle(x);
      var kind = ['wired', 'wireless'].includes(x.link_kind) ? x.link_kind : 'unknown';
      counts[kind]++;
      var connection = linkLabel(x) || '接入未知';
      var info = [x.ip && x.ip !== name && x.ip, x.brand, x.type].filter(Boolean).join(' · ');
      var signal = [x.rssi_dbm != null && x.rssi_dbm + ' dBm', x.link_rate_mbps != null &&
        x.link_rate_mbps + ' Mbps'].filter(Boolean).join(' · ');
      var words = [name, x.hostname, x.alias, x.brand, x.type, x.mac, x.registrant, x.iface, connection, x.client,
        x.private_mac && '私有地址'].concat(x.ips, x.clients).filter(Boolean).join(' ').toLowerCase();
      var linkIcon = kind === 'wireless' ? '<path d="M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6 6 0 0 1 8 0M12 20h.1"/>' :
        kind === 'wired' ? '<path d="M5 3h14v9l-4 4H9l-4-4ZM9 4v4m3-4v4m3-4v4m-3 8v5"/>' : '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3l-1 2m0 3h.1"/>';
      return '<button type="button" class="fl-device-table-row" data-fl-device="' + esc(deviceKey(x)) +
        '" data-fl-kind="' + kind + '" data-fl-keywords="' + esc(words) + '" aria-haspopup="dialog">' +
        '<span class="fl-device-heading">' + deviceIcon(x) + '<span><b title="' + esc(name) + '">' + esc(name) + '</b>' +
        '<small>' + esc(info || x.mac || '暂无设备信息') + (x.private_mac ? ' <em>私有地址</em>' : '') + '</small></span></span>' +
        '<span class="fl-device-access"><svg viewBox="0 0 24 24" aria-hidden="true">' + linkIcon + '</svg><span>' +
        esc(connection) + '<small>' + esc(signal || x.iface || '—') + '</small></span></span>' +
        '<span class="fl-device-volume"><b>' + esc(trafficValue(x.total)) + '</b><small>' + num(x.flows) + ' 条连接</small></span>' +
        '<span class="fl-device-pair"><span>↓ ' + esc(trafficValue(x.down)) + '</span><span>↑ ' + esc(trafficValue(x.up)) +
        '</span></span><span class="fl-device-arrow" aria-hidden="true">›</span></button>';
    }).join('');
    var filters = [['all', '全部'], ['wired', '有线'], ['wireless', '无线'], ['unknown', '接入未知']].map(function (p) {
      return '<button type="button" data-fl-link-filter="' + p[0] + '">' + p[1] + ' ' + counts[p[0]] + '</button>';
    }).join('');
    return '<section data-fl-devices><div class="fl-device-tools"><div role="group" aria-label="接入方式">' + filters +
      '</div><input type="search" aria-label="搜索设备" data-fl-device-search placeholder="搜索名称 / IP / MAC / 品牌" value="' +
      esc(this.deviceSearch) + '"></div>' + body + '<div class="fl-card fl-empty" data-fl-no-device hidden>' +
      (devices.length ? '没有符合条件的设备' : '暂无已计量的设备') + '</div></section>';
  };
  App.prototype.services = function () {
    var s = this.state.status || {}, traffic = M.traffic(s, this.state.catalog, undefined, this.state.deviceInfo);
    var self = this;
    var rows = traffic.apps.map(function (x) {
      return '<tr><td><div class="fl-table-primary">' + appIcon(x, self.opts.iconOptions) +
        '<span><strong>' + esc(x.name) + '</strong><small>' + esc(x.category) + ' · #' + esc(x.id) +
        '</small></span></div></td><td>' + num(x.flows) + '</td><td>' + bytes(x.up) + '</td><td>' + bytes(x.down) + '</td></tr>';
    }).join('') || '<tr><td colspan="4">' + empty('暂无服务结果') + '</td></tr>';
    var selected = this.state.selectedDeviceKey && traffic.devices.find(function (item) { return deviceKey(item) === self.state.selectedDeviceKey; });
    return this.heading('服务与设备', '按本次运行累计流量排序。接入信息来自最近一次本地查询，连接数为累计值。') +
      this.deviceList(traffic.devices) + card('服务结果', '<div class="fl-table-wrap"><table><thead><tr><th>服务</th>' +
      '<th>流</th><th>上行</th><th>下行</th></tr></thead><tbody>' + rows + '</tbody></table></div>') +
      (selected ? this.deviceDetail(selected) : '');
  };
  App.prototype.unknown = function () {
    var rec = this.state.records || {}, rows = rec.rows || [], filtered = M.matchRecords ? M.matchRecords(rows, this.recordMode, this.recordSearch) : rows;
    var endpoints = M.endpoints(filtered);
    var repeats = M.repeatedUnknown(filtered);
    function gapLine(row) {
      var label = M.gapLabel(row);
      return label ? '<small>' + esc(label) + '</small>' : '';
    }
    var summary = endpoints.length ? '<div class="fl-chip-list">' + endpoints.map(function (g) {
      var x = g.row;
      return '<span class="fl-service-chip"><b>' + esc(x.name || x.id) + '</b><small>' +
        esc(x.dst + ' · ' + String(x.proto).toUpperCase() + '/' + x.port) + ' · ' +
        num(g.count) + ' 条记录 · ' + num(g.flows) + ' 流</small></span>';
    }).join('') + '</div>' : '';
    if (repeats.length) {
      summary += '<p class="fl-help fl-summary-note">同一客户端重复访问的未识别目标 · 显示最频繁的 ' +
        num(Math.min(5, repeats.length)) + ' 组，导出保留逐条明细和源端口。</p><div class="fl-chip-list">' +
        repeats.slice(0, 5).map(function (g) {
          var x = g.row;
          return '<span class="fl-service-chip"><b>' + esc(x.host || x.dst) + ' · ' +
            num(g.count) + ' 条</b><small>' + esc(x.client + ' → ' + x.dst + ' · ' +
            String(x.proto).toUpperCase() + '/' + x.port) + '</small><small>' +
            esc(reason(x.reason)) + ' · ' + esc(evidence(x.evidence)) + '</small>' +
            gapLine(x) + '</span>';
        }).join('') + '</div>';
    }
    var body = filtered.length ? filtered.map(function (x) {
      return '<tr><td>' + esc(x.client || '—') + '</td><td><strong>' + esc(x.name || x.host || x.dst || '—') +
        '</strong><small>' + esc([x.name && x.host, (x.name || x.host) && x.dst].filter(Boolean).join(' · ')) +
        '</small></td><td>' + esc(String(x.proto || '').toUpperCase()) + ' / ' + esc(x.port == null ? '' : x.port) +
        '<small>源端口 ' + esc(x.sport == null ? '—' : x.sport) + '</small></td><td>' +
        pill(reason(x.reason), x.id > 0 ? 'ok' : 'attention') + gapLine(x) + '</td><td>' +
        esc(evidence(x.evidence)) + '</td><td>' + num(x.flows) + '</td></tr>';
    }).join('') : '<tr><td colspan="6">' + empty('当前筛选没有记录。明细默认关闭，请在采集中按时限开启。') + '</td></tr>';
    return this.heading('其他 / 未识别', '可按域名、目标 IP、端口、协议、客户端和原因检索。细分原因支持中文或代码。',
      this.link('capture', '采集设置') + '<button class="fl-button primary" data-fl-action="export">导出当前 CSV</button>' +
      '<button class="fl-button" data-fl-action="export-ndjson">导出 NDJSON</button>') +
      card('记录筛选 <small data-fl-filter-count>' + num(filtered.length) + ' / ' + num(rows.length) + ' 行 · 被覆盖 ' + num(rec.evicted) + ' 行</small>', '<div class="fl-form-grid fl-record-filter"><label>范围<select data-fl-record-mode><option value="all" ' + (this.recordMode === 'all' ? 'selected' : '') + '>全部</option><option value="unknown" ' + (this.recordMode === 'unknown' ? 'selected' : '') + '>未识别</option><option value="known" ' + (this.recordMode === 'known' ? 'selected' : '') + '>已识别</option></select></label><label>关键词<input data-fl-record-search value="' + esc(this.recordSearch) + '" placeholder="域名、IP、端口、原因、客户端"></label></div><div data-fl-endpoints>' + summary + '</div><div class="fl-table-wrap" id="fl-records-table"><table><thead><tr><th>客户端</th><th>域名 / 目标</th><th>协议 / 端口</th><th>原因</th><th>证据</th><th>流</th></tr></thead><tbody>' + body + '</tbody></table></div>');
  };
  App.prototype.renderRecordsBody = function () {
    var self = this, view = document.createElement('div');
    view.innerHTML = this.unknown();
    ['[data-fl-filter-count]', '[data-fl-endpoints]', '#fl-records-table'].forEach(function (selector) {
      var current = self.root.querySelector(selector), next = view.querySelector(selector);
      if (current && next) current.replaceWith(next);
    });
  };
  App.prototype.routes = function () {
    var p = this.state.policy || {}, st = p.state || {}, lines = st.lines || [];
    var takeover = p.error ? '接管状态未知。' : (st.active ? '当前已接管。' : '当前未接管。');
    var warning = p.error ? '<div class="fl-notice warn">' + esc(p.error) + '</div>' : '';
    var rows = lines.length ? lines.map(function (x) { return '<tr><td><strong>WAN ' + esc(x.id) + '</strong><small>' + esc(x.dev) + '</small></td><td>' + pill(x.health || 'unknown', x.health === 'up' ? 'ok' : 'warn') + '</td><td>' + esc(x.connections == null ? '未知' : x.connections) + '</td><td>' + bytes(x.tx_bytes) + '</td><td>' + bytes(x.rx_bytes) + '</td></tr>'; }).join('') : '<tr><td colspan="5">' + empty('策略控制器尚未返回线路状态') + '</td></tr>';
    var cfg = this.draft !== null ? this.draft : p.config || '# FlowLoom 策略\nlan br-lan 192.0.2.0/24\nreserves 24 1000 11000\nwan 1 telecom wan0 198.51.100.1 198.51.100.2 0.0.0.0/0 100 1\nwan 2 mobile wan1 203.0.113.1 203.0.113.2 0.0.0.0/0 100 3\ngroup dual balanced random 1:10:1 2:10:3\ngroup backup main random 1:10:1 2:20:1\nservice 1001 dual\nfallback 4 * * tcp 443 dual\ndefault backup\n';
    var builder = '<div class="fl-builder">' +
      '<div class="fl-builder-group"><h3>局域网与线路</h3>' +
      '<p class="fl-help">附加目标网段会在对应 WAN 路由表中增加一条目标路由。无需额外路由时保留 0.0.0.0/0。</p>' +
      '<div class="fl-form-grid">' +
      '<label>LAN 接口<input data-fl-p="lan" value="br-lan"></label>' +
      '<label>LAN 源前缀<input data-fl-p="prefix" value="192.0.2.0/24"></label>' +
      '<label>WAN 1 接口<input data-fl-p="wan1dev" value="wan0"></label>' +
      '<label>WAN 1 网关<input data-fl-p="wan1gw" value="198.51.100.1"></label>' +
      '<label>WAN 1 本机地址<input data-fl-p="wan1local" value="198.51.100.2"></label>' +
      '<label>WAN 1 附加目标网段<input data-fl-p="wan1source" value="0.0.0.0/0"></label>' +
      '<label>WAN 1 权重<input data-fl-p="wan1weight" type="number" min="1" max="1000" value="1"></label>' +
      '<label>WAN 2 接口<input data-fl-p="wan2dev" value="wan1"></label>' +
      '<label>WAN 2 网关<input data-fl-p="wan2gw" value="203.0.113.1"></label>' +
      '<label>WAN 2 本机地址<input data-fl-p="wan2local" value="203.0.113.2"></label>' +
      '<label>WAN 2 附加目标网段<input data-fl-p="wan2source" value="0.0.0.0/0"></label>' +
      '<label>WAN 2 权重<input data-fl-p="wan2weight" type="number" min="1" max="1000" value="3"></label></div></div>' +
      '<div class="fl-builder-group"><h3>选路组</h3>' +
      '<div class="fl-form-grid">' +
      '<label>分配方式<select data-fl-p="select"><option value="random">加权随机</option></select></label>' +
      '<label>静态规则组<select data-fl-p="rulegroup"><option value="dual" selected>按权重分配</option><option value="backup">主备切换</option></select></label>' +
      '<label>默认组<select data-fl-p="defaultgroup"><option value="dual">按权重分配</option><option value="backup" selected>主备切换</option></select></label></div></div>' +
      '<div class="fl-builder-group"><h3>应用与条件</h3>' +
      '<p class="fl-help">新连接按顺序匹配，首条命中生效。<br>静态规则（rule） → 已学习的应用（service） → 兜底规则（fallback） → 默认组（default）。<br>要优先按应用分流，请将通用 TCP 443 放在兜底规则中。应用组与兜底组选用同一组时，选路方式相同。</p>' +
      '<div class="fl-form-grid">' +
      '<label>服务编号<input data-fl-p="serviceid" value="1001"></label>' +
      '<label>应用组<select data-fl-p="servicegroup"><option value="dual" selected>按权重分配</option><option value="backup">主备切换</option></select></label>' +
      '<label>静态规则源地址<input data-fl-p="rulesrc" value="*"></label>' +
      '<label>静态规则目标地址<input data-fl-p="ruledst" value="*"></label>' +
      '<label>静态规则协议<select data-fl-p="ruleproto"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="*">任意</option></select></label>' +
      '<label>静态规则端口<input data-fl-p="ruleport" value="443"></label>' +
      '<label>兜底规则源地址<input data-fl-p="fallbacksrc" value="*"></label>' +
      '<label>兜底规则目标地址<input data-fl-p="fallbackdst" value="*"></label>' +
      '<label>兜底规则协议<select data-fl-p="fallbackproto"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="*">任意</option></select></label>' +
      '<label>兜底规则端口<input data-fl-p="fallbackport" value="443"></label>' +
      '<label>兜底规则组<select data-fl-p="fallbackgroup"><option value="dual" selected>按权重分配</option><option value="backup">主备切换</option></select></label>' +
      '<label class="fl-switch"><input type="checkbox" data-fl-p="rule"><span></span>加入静态规则</label>' +
      '<label class="fl-switch"><input type="checkbox" data-fl-p="service" checked><span></span>加入应用条件</label>' +
      '<label class="fl-switch"><input type="checkbox" data-fl-p="fallback" checked><span></span>加入兜底规则</label></div></div>' +
      '<button class="fl-button primary" data-fl-action="policy-build">生成策略文本</button></div>';
    var preview = this.preview ? '<div data-fl-preview>' + card('策略预览', '<pre class="fl-preview">' + esc(this.preview) + '</pre>') + '</div>' : '';
    return warning + this.heading('线路与分流', '新连接按策略选线，已有连接保留原有连接跟踪标记。' + takeover, '<button class="fl-button" data-fl-action="route-plan">预览</button><button class="fl-button primary" data-fl-action="route-apply">应用</button><button class="fl-button danger" data-fl-action="route-stop">停止接管</button>') + card('线路状态', '<div class="fl-table-wrap"><table><thead><tr><th>线路</th><th>健康</th><th>选路次数</th><th>发送</th><th>接收</th></tr></thead><tbody>' + rows + '</tbody></table></div>') + preview + card('基础配置器', builder) + card('高级策略文本', '<p class="fl-help">先生成或手工编辑，预览成功后再应用。示例使用文档保留网段，请换成实际地址和接口。基础配置未设置主动探测，主备切换需另行添加 probe 行。</p><textarea class="fl-code" data-fl-route-config spellcheck="false">' + esc(cfg) + '</textarea>');
  };
  App.prototype.rules = function () {
    var s = this.state.status || {}, c = this.state.catalog || {}, services = c.services || [], r = s.rules || {};
    return this.heading('规则与诊断', '查看本机规则目录、观察损失和未识别原因。') + card('当前规则库', '<div class="fl-rule-hero"><div><strong>' + esc(r.version == null ? '—' : r.version) + '</strong><span>发行版本</span></div><div><strong>' + num(r.count) + '</strong><span>条目</span></div><div><strong>' + (s.capabilities && s.capabilities.policy ? '可用' : '未启用') + '</strong><span>策略模块</span></div></div>') + this.capacity(s) + this.gaps(s.gaps) + card('服务目录', services.length ? '<div class="fl-chip-list">' + services.map(function (x) { return '<span class="fl-service-chip"><b>' + esc(x.name) + '</b><small>' + esc(x.category || '其他') + ' · #' + esc(x.id) + '</small></span>'; }).join('') + '</div>' : empty('目录为空'));
  };
  App.prototype.capture = function () {
    var set = this.state.settings || {};
    var learning = this.state.status.capabilities && this.state.status.capabilities.policy === true;
    return this.heading('采集与隐私', '识别观察默认关闭。保存后立即重启或停止核心服务，已有明细会清空。') + card('基础设置', '<div class="fl-form-grid"><label class="fl-switch"><input type="checkbox" data-fl-enabled ' + (set.enabled ? 'checked' : '') + '><span></span>开启识别观察</label><label>观察接口<input data-fl-interface value="' + esc(set.interface || 'br-lan') + '"></label><label>资源档位<select data-fl-profile><option value="tiny" ' + (set.profile === 'tiny' ? 'selected' : '') + '>tiny · 1,024 流</option><option value="small" ' + (set.profile === 'small' ? 'selected' : '') + '>small · 4,096 流</option><option value="medium" ' + (set.profile === 'medium' ? 'selected' : '') + '>medium · 8,192 流</option><option value="large" ' + (set.profile === 'large' ? 'selected' : '') + '>large · 65,536 流</option></select></label><label>模式<select data-fl-mode><option value="observe" ' + (set.mode === 'observe' ? 'selected' : '') + '>观察</option><option value="count" ' + (set.mode === 'count' ? 'selected' : '') + '>仅计数</option></select></label>' + (learning ? '<label class="fl-switch"><input type="checkbox" data-fl-learning ' + (set.learning ? 'checked' : '') + '><span></span>后续连接允许学习</label>' : '') + '<label class="fl-switch"><input type="checkbox" data-fl-http ' + (set.http ? 'checked' : '') + '><span></span>允许明文 HTTP Host</label></div><button class="fl-button primary" data-fl-action="configure">保存并应用</button>') +
      card('明细留存', '<div data-fl-detail>' + this.detailPanel() + '</div>' +
        '<p class="fl-help">默认关闭，最多保留最近 256 条，满后覆盖旧记录。到期或重启清空。可在“其他 / 未识别”导出域名、目标 IP、端口和识别证据。</p>');
  };
  App.prototype.detailPanel = function () {
    var left = this.state.status.detail_left || 0, busy = this.detailPending;
    var title = busy ? '等待核心确认' : this.stopRequested ? '停止尚未确认' : (left > 0 ? '已开启' : '已关闭');
    var subtitle = busy ? (busy === 'start' ? '正在开启' : '正在停止并清空') :
      this.stopRequested ? '请检查服务状态或重试停止' :
      (left > 0 ? '剩余 ' + duration(left) : '未保存逐条记录');
    return '<div class="fl-capture"><div class="fl-capture-status"><b>' + title + '</b><span>' +
      esc(subtitle) + '</span></div><div class="fl-actions">' +
      '<button class="fl-button primary" data-fl-action="capture-start"' +
      (!busy && this.state.settings.enabled ? '' : ' disabled') + '>开启 7 天</button>' +
      '<button class="fl-button" data-fl-action="capture-stop"' +
      (busy ? ' disabled' : '') + '>停止并清空</button></div></div>';
  };
  scope.FlowLoomUI = { mount: function (root, api, opts) { var app = new App(root, api, opts); root._flowloom = app; return root; } };
})(window);
