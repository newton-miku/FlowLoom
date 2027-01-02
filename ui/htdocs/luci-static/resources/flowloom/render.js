// SPDX-License-Identifier: GPL-2.0-only
(function (scope) {
  'use strict';
  var M = scope.FlowLoomModel || {};
  var rulePageSize = 48;
  var ruleCollator = typeof Intl !== 'undefined' && Intl.Collator ? new Intl.Collator('zh') : null;
  function compareRuleText(a, b) {
    return ruleCollator ? ruleCollator.compare(a || '', b || '') : String(a || '').localeCompare(b || '');
  }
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
  var skeleton = function (width) {
    return '<span class="fl-skeleton fl-placeholder" aria-hidden="true" style="--fl-placeholder:' + (width || '72%') + '"></span>';
  };
  var metric = function (label, value, note, kind, trigger) {
    var path = {
      primary: 'M4 19V9m8 10V4m8 15v-6',
      download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
      upload: 'M12 15V3M7 8l5-5 5 5M4 16v4h16v-4'
    }[kind] || 'M21 12a9 9 0 1 1-9-9m0 9V3m0 9h9m-4-8 3 3';
    return '<div class="fl-metric ' + kind + '"' + (trigger || '') + '><div class="fl-metric-label">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>' + esc(label) +
      (trigger ? '<span class="fl-metric-link">明细 ›</span>' : '') +
      '</div><strong>' + value + '</strong><small title="' + esc(note) + '">' + esc(note) + '</small></div>';
  };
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
  // Keep ordinary link devices in the picker. The daemon still validates the
  // selected interface on start, so this list is a convenience and not a
  // claim that every firmware interface is observable.
  var validIface = function (name) {
    return typeof name === 'string' && /^(?!\.{1,2}$)[\w.][\w.-]{0,14}$/.test(name);
  };
  function interfaceNames(value) {
    return typeof value === 'string' && value ? value.split(',') : [];
  }
  // The backend owns topology discovery. Apply its pairwise exclusions in
  // both directions, without trusting a device omitted by a later refresh.
  function observerChoices(snapshot, value) {
    var selected = interfaceNames(value), rows = [], seen = new Set();
    var pairs = snapshot.conflicts.filter(function (pair) { return Array.isArray(pair) && pair.length === 2; });
    var singles = new Set(snapshot.devices.filter(function (row) {
      return row && (row.single_only === true || row.role === 'unknown');
    }).map(function (row) { return row.name; }));
    var kinds = { bridge: '网桥', ethernet: '以太网', vlan: 'VLAN', port: '端口', wireless: '无线' };
    var valid = selected.length > 0 && selected.length <= snapshot.max && new Set(selected).size === selected.length;
    function add(row) {
      var name = row && row.name;
      if (!validIface(name) || seen.has(name)) return;
      seen.add(name);
      var checked = selected.includes(name), recommended = snapshot.recommended.includes(name);
      var conflict = pairs.find(function (pair) {
        return pair.includes(name) && pair.some(function (n) { return n !== name && selected.includes(n); });
      });
      var reason = row.blocked || (row.role === 'wan' ? '外网接口' : '');
      if (!reason && conflict) reason = '与 ' + (conflict[0] === name ? conflict[1] : conflict[0]) + ' 冲突';
      if (!reason && selected.some(function (n) { return n !== name && (singles.has(n) || singles.has(name)); }))
        reason = '不可同时观察';
      if (!reason && !checked && selected.length >= snapshot.max) reason = '已达上限';
      if (checked && reason) valid = false;
      var members = Array.isArray(row.members) ? row.members.filter(validIface) : [];
      var label = [recommended && '推荐', Object.prototype.hasOwnProperty.call(kinds, row.kind) && kinds[row.kind],
        singles.has(name) && '仅单选', row.up === false && '未启用',
        members.length && '覆盖 ' + members.join('、')].filter(Boolean).join(' · ');
      rows.push({ name: name, checked: checked, disabled: !checked && !!reason, reason: reason, label: label });
    }
    snapshot.devices.forEach(add);
    selected.forEach(function (name) {
      if (!seen.has(name)) {
        valid = false;
        add({ name: name, blocked: '接口不可用' });
      }
    });
    var hint = !selected.length ? '请选择观察接口。' : !valid ? '请取消勾选不可用或冲突的接口。' :
      selected.length > 1 ? '多接口分别统计，自动关闭后续连接学习。' :
        '选择网桥后，无需再选其成员端口。';
    return { rows: rows, valid: valid, count: selected.length, max: snapshot.max, selected: selected,
      hint: [snapshot.warning, hint].filter(Boolean).join(' ') };
  }
  var observerInterfaces = function (snapshot, current, saved) {
    var rows = [];
    Object.keys(snapshot || {}).forEach(function (name) {
      var x = snapshot[name] || {}, flags = x.flags || {}, kind = x.devtype;
      if (!validIface(name) || name === 'lo' || flags.loopback || flags.pointtopoint ||
          ['ppp', 'tunnel', 'loopback', 'dummy'].includes(kind) ||
          /^(?:pppoe-|tailscale\d|dummy\d)/.test(name)) return;
      if (x.type != null ? +x.type !== 1 : !(x.bridge || x.wireless || ['bridge','ethernet','dsa','vlan'].includes(kind))) return;
      var bridge = x.bridge || kind === 'bridge';
      var label = bridge ? '网桥' : x.wireless ? '无线' : kind === 'dsa' ? '交换端口' : '网络设备';
      if (x.master && validIface(x.master)) label += ' · ' + x.master;
      if (x.up === false || flags.up === false) label += ' · 未启用';
      rows.push({ name: name, label: name + ' · ' + label, order: name === 'br-lan' ? 0 : bridge ? 1 : x.master ? 2 : 3 });
    });
    rows.sort(function (a, b) { return a.order - b.order || a.name.localeCompare(b.name); });
    // Do not silently move a saved observer to the first available interface.
    if (current && !rows.some(function (row) { return row.name === current; }))
      rows.unshift({ name: current, label: current + (current === saved ? ' · 当前配置' : ' · 待保存'), missing: true });
    return rows;
  };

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
    if (x.ifindex && x.key) return x.key;
    return String(x.mac || x.client || x.ip || x.key || x.hostname || x.name || 'unknown');
  };
  var recordTime = function (value) {
    var n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || typeof Date !== 'function') return '—';
    var date = new Date(n * 1000);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
  };
  var recordTarget = function (row) {
    if (!row) return '—';
    return row.host || row.dst || '—';
  };
  function accessTrigger(type, key, label) {
    return ' data-fl-access="' + type + '" data-fl-access-key="' + esc(key) +
      '" role="button" tabindex="0" aria-haspopup="dialog" aria-label="查看' + esc(label) + '详情"';
  }
  function focusAccess(root, type, key) {
    // Match a keyboard trigger, never the (duplicate) SVG chart segment.
    var rows = root.querySelectorAll('[data-fl-access][tabindex]');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row.hidden && row.getAttribute('data-fl-access') === type && row.getAttribute('data-fl-access-key') === key) {
        row.focus({ preventScroll: true });
        return;
      }
    }
  }
  var detailValue = function (value) { return value == null || value === '' ? '—' : esc(value); };
  var identitySource = function (value) {
    if (value === 'hostname') return '主机名';
    if (value === 'oui') return 'MAC 厂商前缀（OUI）';
    if (value === 'manual') return '手动设置';
    return value;
  };
  var deviceIcon = function (item, options) {
    var x = deviceMeta(item);
    var logo = scope.FlowLoomIcons && typeof scope.FlowLoomIcons.device === 'function' ?
      scope.FlowLoomIcons.device(x.brand, options) : '';
    var typed = /手机|平板|电视|盒子|游戏|电脑|笔记本|智能|路由|IoT|音箱|打印|摄像|存储|手表/i.test(x.type || '');
    var macEnd = /^([\da-f]{2}:){5}[\da-f]{2}$/i.test(x.mac) ? x.mac.slice(-2).toUpperCase() : '';
    var fallback = macEnd || (x.ip && x.ip.split(/[.:]/).pop().slice(-2)) || '?';
    var style = typed ? 'typed' : 'fallback';
    var art = typed ? deviceArt(x.type) :
      '<text x="12" y="17.5" text-anchor="middle" font-size="15" font-weight="700" stroke="none" fill="currentColor">' + esc(fallback) + '</text>';
    return '<span class="fl-device-icon ' + style + '" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + art + '</svg>' + logo + '</span>';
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
    return [x.ip !== deviceTitle(x) && x.ip, x.observer, x.brand, x.type && x.type !== '未知设备' && x.type,
      linkLabel(x), x.private_mac && '私有地址']
      .filter(Boolean).join(' · ') || num(x.flows) + ' 条连接';
  };
  var lease = function (status) {
    if (!status || status.online !== true) return null;
    var left = status.detail_left;
    return Number.isInteger(left) && left >= 0 && left <= 604800 ? left : null;
  };
  function App(root, api, opts) {
    this.root = root; this.api = api || {}; this.opts = opts || {};
    this.writeAllowed = this.opts.canWrite !== false;
    this.page = this.opts.page;
    this.timer = null; this.active = true;
    this.refreshId = 0; this.detailId = 0; this.detailPending = ''; this.stopRequested = false;
    this.expiryTimer = null; this.confirmTimer = null; this.expires = 0;
    this.recordError = false; this.detailNotice = '';
    this.privateRevoked = false; this.permissionId = 0;
    this.capturePoll = null; this.lastResume = null;
    this.httpId = 0;
    this.http = {};
    this.traceId = 0;
    this.trace = {};
    this.deviceInfoAt = 0;
    this.refreshing = false;
    this.deviceFilter = 'all'; this.deviceSearch = '';
    this.ruleCategory = 'all'; this.ruleSearch = ''; this.rulePage = 0;
    this.ruleInfo = null; this.ruleReadAt = 0; this.rulePoll = null;
    this.rulePending = ''; this.ruleError = ''; this.ruleEpoch = 0;
    this.ruleUpload = { phase: 'idle' };
    this.wan = null; this.wanReadAt = 0; this.wanOpen = false;
    this.interfaces = {}; this.observers = null;
    this.captureDraft = {}; this.saving = false;
    this.state = { tab: this.page || 'overview', status: {}, records: {}, policy: {}, settings: {}, catalog: {}, deviceInfo: {}, notice: '', loading: true, selectedDeviceKey: '', detailContext: null };
    this.draft = null; this.preview = ''; this.builderValues = {}; this.recordMode = 'all'; this.recordSearch = '';
    this.pagingJob = null; this.searchTimer = null;
    if (scope.FlowLoomIcons && typeof scope.FlowLoomIcons.bind === 'function') scope.FlowLoomIcons.bind(root);
    this._bind(); this.watchVisibility(); this.render(); this.refresh();
  }
  // The LuCI view supplies the permission. A live downgrade must invalidate
  // requests and remove private content even when no further poll will run.
  Object.defineProperty(App.prototype, 'canWrite', {
    get: function () { return this.writeAllowed && !this.privateRevoked; },
    set: function (allowed) {
      this.writeAllowed = allowed === true;
      if (!this.writeAllowed && this.active && !this.privateRevoked) this.revokePrivate();
    }
  });
  App.prototype.watchVisibility = function () {
    if (this.page && this.page !== 'capture') return;
    var self = this, doc = scope.document;
    this.onResume = function (event) {
      if (event.type === 'pagehide' || (doc && doc.hidden)) {
        self.lastResume = null;
        self.resetHttp();
        self.paintHttp();
        self.resetTrace();
        self.paintTrace();
        return;
      }
      if (event.type === 'pageshow' && !event.persisted) return;
      self.pollCapture(true);
    };
    if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', this.onResume);
    if (scope.addEventListener) scope.addEventListener('pageshow', this.onResume);
    if (scope.addEventListener) scope.addEventListener('pagehide', this.onResume);
  };
  App.prototype._bind = function () {
    var self = this;
    this.root.classList.add('fl-root');
    if ((!this.page || this.page === 'capture') && scope.document && scope.document.addEventListener) {
      this.dismissPicker = function (event) {
        var picker = self.root.querySelector && self.root.querySelector('.fl-observers details[open]');
        if (picker && !picker.contains(event.target)) picker.open = false;
      };
      scope.document.addEventListener('pointerdown', this.dismissPicker, true);
      scope.document.addEventListener('focusin', this.dismissPicker, true);
    }
    this.root.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-fl-tab]');
      if (t && !self.page) {
        self.discardAccess();
        self.resetHttp();
        self.resetTrace();
        if (self.state.tab === 'rules') self.cancelRuleWatch();
        if (self.state.tab === 'unknown' && !self.detailPending) {
          ++self.detailId;
          self.cancelPages();
          // Clear private data on navigation but keep the active lease timer.
          // The deadline must still revoke access when no further poll runs.
          self.recordSearch = '';
        }
        self.state.tab = t.getAttribute('data-fl-tab');
        self.state.records = {};
        self.render();
        if (self.state.tab === 'unknown') self.readDetails();
        else if (['capture', 'rules', 'overview'].includes(self.state.tab)) self.refresh();
        return;
      }
      var filter = e.target.closest && e.target.closest('[data-fl-link-filter]');
      if (filter) {
        self.deviceFilter = filter.getAttribute('data-fl-link-filter');
        self.filterDeviceList();
        return;
      }
      var grouping = e.target.closest && e.target.closest('[data-fl-reason-group]');
      if (grouping && self.state.tab === 'rules') {
        self.reasonGroup = grouping.getAttribute('data-fl-reason-group');
        self.render();
        var list = self.root.querySelector('[data-fl-gaps]');
        if (list) list.scrollTop = 0;
        return;
      }
      var access = e.target.closest && e.target.closest('[data-fl-access]');
      if (access) {
        self.openAccess(access.getAttribute('data-fl-access'), access.getAttribute('data-fl-access-key'));
        return;
      }
      var period = e.target.closest && e.target.closest('[data-fl-history-period]');
      if (period && self.state.detailContext) {
        self.readHistory(self.state.detailContext, period.getAttribute('data-fl-history-period'));
        return;
      }
      var drill = e.target.closest && e.target.closest('[data-fl-history-service]');
      if (drill && self.state.detailContext) {
        self.historyDrill(self.state.detailContext, drill.getAttribute('data-fl-history-service'));
        return;
      }
      var hour = e.target.closest && e.target.closest('[data-fl-history-hour]');
      if (hour && self.state.detailContext) {
        self.readHistory(self.state.detailContext, 'hours', Number(hour.getAttribute('data-fl-history-hour')));
        return;
      }
      var wanToggle = e.target.closest && e.target.closest('[data-fl-wan-toggle]');
      if (wanToggle) {
        self.wanOpen = !self.wanOpen;
        wanToggle.setAttribute('aria-expanded', String(self.wanOpen));
        wanToggle.nextElementSibling.hidden = !self.wanOpen;
        return;
      }
      var close = e.target.closest && e.target.closest('[data-fl-access-close]');
      if (close || (e.target.matches && e.target.matches('[data-fl-access-dialog]'))) {
        self.closeAccess();
        return;
      }
      var a = e.target.closest && e.target.closest('[data-fl-action]'); if (a) Promise.resolve(self.action(a.getAttribute('data-fl-action'))).catch(function (err) {
        self.state.notice = '操作失败：' + (err.message || err);
        self.render();
      });
    });
    this.root.addEventListener('keydown', function (e) {
      var picker = e.key === 'Escape' && e.target.closest && e.target.closest('.fl-observers details[open]');
      if (picker) {
        e.preventDefault();
        picker.open = false;
        picker.querySelector('summary').focus({ preventScroll: true });
        return;
      }
      if (e.key === 'Escape' && self.state.detailContext) {
        e.preventDefault();
        self.closeAccess();
        return;
      }
      var target = e.target.closest && e.target.closest('[data-fl-access]');
      if (!target || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      if (!e.repeat) self.openAccess(target.getAttribute('data-fl-access'), target.getAttribute('data-fl-access-key'));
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
      if (e.target.matches('[data-fl-rule-search]')) {
        self.ruleSearch = e.target.value;
        self.rulePage = 0;
        self.renderRuleCatalogBody();
      }
      if (e.target.matches('[data-fl-record-search]')) {
        self.recordSearch = e.target.value;
        if (self.state.status.detail_paging) self.searchPages(null);
        else self.renderRecordsBody();
      }
      if (e.target.matches('[data-fl-access-search]') && self.state.detailContext) {
        self.state.detailContext.query = e.target.value;
        if (self.state.detailContext.page) self.searchPages(self.state.detailContext);
        else self.paintAccessRows();
      }
      if (e.target.matches('[data-fl-setting]')) self.stageSetting(e.target);
      if (e.target.matches('[data-fl-trace-input]')) self.stageTrace(e.target);
    });
    this.root.addEventListener('change', function (e) {
      if (e.target.matches('[data-fl-trace-select]')) self.stageTrace(e.target);
      if (e.target.matches('[data-fl-observer]') && self.observers) {
        var names = interfaceNames(self.captureValues().interface).filter(function (name) { return name !== e.target.value; });
        if (e.target.checked) names.push(e.target.value);
        self.stageSetting({ getAttribute: function () { return 'interface'; }, value: names.join(',') });
      }
      if (e.target.matches('[data-fl-record-mode]')) {
        self.recordMode = e.target.value;
        if (self.state.status.detail_paging) self.searchPages(null, true);
        else self.renderRecordsBody();
      }
      if (e.target.matches('[data-fl-setting]')) self.stageSetting(e.target);
      if (e.target.matches('[data-fl-rule-category]')) {
        self.ruleCategory = e.target.value;
        self.rulePage = 0;
        self.renderRuleCatalogBody();
      }
      if (e.target.matches('[data-fl-rule-page]')) {
        self.rulePage = Number(e.target.value) || 0;
        self.renderRuleCatalogBody('[data-fl-rule-page]');
      }
      if (e.target.matches('[data-fl-rule-upload]')) self.selectRuleFile(e.target);
    });
  };
  App.prototype.stageSetting = function (el) {
    if (!el || !this.canWrite || this.failed || this.saving || this.state.loading) return;
    var key = el.getAttribute('data-fl-setting');
    if (!key) return;
    var value = el.type === 'checkbox' ? !!el.checked : el.value;
    if (value === (key === 'interface' ? this.savedInterfaces() : this.state.settings[key])) delete this.captureDraft[key];
    else this.captureDraft[key] = value;
    this.paintSettings();
  };
  App.prototype.discardAccess = function () {
    var c = this.state.detailContext;
    if (c) {
      this.cancelPages();
      c.page = null;
      if (c.timer) clearTimeout(c.timer);
      ++c.request;
      c.rows = [];
      c.query = '';
      c.range = c.history = c.visits = c.drill = null;
      c.addresses = null;
      c.item = null;
    }
    this.state.detailContext = null;
    this.state.selectedDeviceKey = '';
  };
  App.prototype.closeAccess = function () {
    var c = this.state.detailContext;
    if (!c) return;
    this.discardAccess();
    var dialog = this.root.querySelector('[data-fl-access-dialog]');
    if (dialog && dialog.open && dialog.close) dialog.close();
    this.render();
    focusAccess(this.root, c.type, c.key);
  };
  App.prototype.destroy = function () {
    this.active = false;
    this.resetHttp();
    this.resetTrace();
    this.cancelRuleWatch();
    this.discardAccess();
    var doc = scope.document;
    if (this.onResume && doc && doc.removeEventListener) doc.removeEventListener('visibilitychange', this.onResume);
    if (this.onResume && scope.removeEventListener) scope.removeEventListener('pageshow', this.onResume);
    if (this.onResume && scope.removeEventListener) scope.removeEventListener('pagehide', this.onResume);
    if (this.dismissPicker && doc && doc.removeEventListener) {
      doc.removeEventListener('pointerdown', this.dismissPicker, true);
      doc.removeEventListener('focusin', this.dismissPicker, true);
    }
    if (this.timer) clearInterval(this.timer);
    if (this.confirmTimer) clearTimeout(this.confirmTimer);
    this.clearRecords();
    this.root.innerHTML = "";
  };
  App.prototype.call = function (name, args) {
    var fn = this.api[name]; if (typeof fn !== 'function') return Promise.resolve({});
    try { return Promise.resolve(fn.apply(this.api, args || [])); } catch (e) { return Promise.reject(e); }
  };

  // Only one private read is active at a time. Releasing an export also
  // clears its accumulated rows while an outstanding RPC is still pending.
  App.prototype.cancelPages = function () {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = null;
    if (this.pagingJob) this.pagingJob.rows.length = 0;
    this.pagingJob = null;
  };
  function sameWindow(status, page) {
    return !!status && !!page && status.detail_paging === true &&
      status.detail_epoch === page.epoch && status.device_epoch === page.run && status.interface === page.iface;
  }
  function checkPage(result, status, limit) {
    if (result && result.ok === false && result.error === 'gap') return false;
    if (result && result.ok === false && result.error === 'expired') throw Error('明细已到期，请刷新。');
    if (!result || result.ok !== true || result.epoch !== status.detail_epoch ||
        typeof result.epoch !== 'string' || !result.epoch ||
        !M.detailSizes.includes(result.capacity) || result.capacity !== status.detail_capacity ||
        !Number.isSafeInteger(result.total) || result.total < 0 || result.total > result.capacity ||
        !Number.isSafeInteger(result.evicted) || result.evicted < 0 ||
        !Array.isArray(result.rows) || result.rows.length > Math.min(result.total, limit) ||
        (result.resume != null && (typeof result.resume !== 'string' || !/^[\w.:-]{1,160}$/.test(result.resume))) ||
        typeof result.next !== 'string' || !/^[\w.:-]{0,160}$/.test(result.next) ||
        typeof result.gap !== 'boolean')
      throw Error('无法确认明细窗口，请刷新。');
    return true;
  }
  App.prototype.pageWindow = async function (status, c, direction, format, current, until) {
    var self = this, previous = c ? c.page : this.state.records;
    var limit = format ? 64 : 32, query = c ? c.query : this.recordSearch, mode = c ? 'all' : this.recordMode;
    var filters;
    try { filters = M.pageFilters(mode, query, c, this.state.catalog); }
    catch (e) { return { warning: e.message, rows: [], epoch: status.detail_epoch,
      run: status.device_epoch, iface: status.interface, capacity: status.detail_capacity, total: status.detail_count }; }
    var cursors = [], cursor = format ? 'oldest' : '', seen = new Set(), visited = new Set();
    if (direction) {
      if (!sameWindow(status, previous) || JSON.stringify(filters) !== previous.filter || !previous.cursors)
        throw Error('筛选条件或明细窗口已变化，请刷新。');
      cursors = previous.cursors.slice();
      if (direction === 'next' && previous.next) {
        cursors.push(previous.cursor || previous.resume || '');
        cursor = previous.next;
      } else if (direction === 'prev' && cursors.length) cursor = cursors.pop();
      else return previous;
    }
    var view = { epoch: status.detail_epoch, run: status.device_epoch, iface: status.interface,
      cursor: cursor, cursors: cursors, filter: JSON.stringify(filters), next: '', rows: [],
      capacity: status.detail_capacity, total: status.detail_count, gap: false };
    if (direction && !c) view.hours = previous.hours;
    var job = this.pagingJob = { rows: [], format: format };
    function active() {
      if (!current() || self.pagingJob !== job) return false;
      if (Date.now() >= until || self.stopRequested || self.detailPending)
        throw Error('明细已停止或到期。');
      return true;
    }
    var last = '', selected = [], ascending = !!format;
    try {
      if (format) this.paintProgress(0);
      // Sparse results may contain only a continuation cursor. Limit
      // automatic lookahead for a view, but never truncate an export.
      do {
        if (!active()) return null;
        if (visited.has(cursor) || visited.size >= 1024) throw Error('页码异常，已取消读取。');
        visited.add(cursor);
        var result = await this.call('records_page', [cursor, limit].concat(filters));
        if (!active()) return null;
        if (result && result.ok === false && result.error === 'stale') {
          if (format) return { warning: '导出快照已释放，请重新导出。', rows: [] };
          // Start a fresh page explicitly. Never append rows from a new
          // view to an older selection, or silently continue an export.
          if (!direction) throw Error('无法建立新的浏览快照。');
          var fresh = await this.pageWindow(status, c, '', '', current, until);
          if (fresh) fresh.notice = '原快照已释放，已返回最新一页。';
          return fresh;
        }
        if (result && result.ok === false && result.error === 'unavailable')
          throw Error('暂时无法分配浏览快照，请稍后重试。');
        if (!checkPage(result, status, limit)) { view.gap = true; view.evicted = previous && previous.evicted; break; }
        if (!cursor) {
          view.resume = result.resume;
          if (!c) view.hours = M.hourSummary(result.hours);
        }
        if ((visited.size > 1 && result.total !== view.total) ||
            (direction && previous.resume && result.total !== previous.total))
          throw Error('明细窗口大小已变化。');
        view.total = result.total;
        view.evicted = result.evicted;
        view.gap = result.gap;
        // Never display a row outside the selected service or device, even
        // if an older RPC implementation ignores a filter.
        selected = c ? M.detailRows(result.rows, c, this.state.catalog) : result.rows;
        selected = M.matchRecords(selected, mode, query);
        if (selected.length !== result.rows.length) throw Error('明细与筛选条件不一致。');
        for (var row of selected) {
          var seq = row && row.seq;
          if (typeof seq !== 'string' || !/^[1-9]\d{0,19}$/.test(seq)) throw Error('明细缺少有效序号。');
          if (seen.has(seq)) continue;
          if (last && (ascending ? (seq.length < last.length || (seq.length === last.length && seq < last)) :
              (seq.length > last.length || (seq.length === last.length && seq > last))))
            throw Error('明细序号异常。');
          if (seen.size >= view.capacity) throw Error('明细超出窗口容量。');
          seen.add(seq);
          last = seq;
          job.rows.push(row);
        }
        cursor = result.next;
        if (format) this.paintProgress(job.rows.length);
        if (cursor && visited.has(cursor)) throw Error('分页游标重复。');
        if (view.gap || !cursor) break;
      } while (format || (!job.rows.length && visited.size < 4));
      view.next = view.gap ? '' : cursor;
      if (!format && !view.gap) view.rows = job.rows;
      else if (!view.gap) view.download = ascending ? job.rows.slice().reverse() : job.rows;
      return view;
    } finally {
      if (this.pagingJob === job) this.pagingJob = null;
    }
  };
  App.prototype.paintProgress = function (count) {
    var hint = this.root.querySelector && this.root.querySelector('[data-fl-page-status]');
    if (hint) hint.textContent = '正在准备导出 · 已读取 ' + num(count) + ' 条';
  };
  App.prototype.searchPages = function (c, immediate) {
    var self = this;
    this.cancelPages();
    if (c) ++c.request;
    else ++this.detailId;
    var search = function () {
      self.searchTimer = null;
      if (!self.active || !self.canWrite) return;
      if (c && self.state.detailContext === c) return self.readAccess();
      if (!c && self.state.tab === 'unknown') return self.readDetails();
    };
    if (immediate) return search();
    this.searchTimer = setTimeout(search, 220);
  };
  App.prototype.revokePrivate = function () {
    this.privateRevoked = true;
    this.resetHttp();
    this.resetTrace();
    this.cancelRuleWatch();
    this.discardAccess();
    ++this.permissionId;
    ++this.refreshId;
    ++this.detailId;
    if (this.confirmTimer) clearTimeout(this.confirmTimer);
    if (this.timer) clearInterval(this.timer);
    this.confirmTimer = this.timer = this.capturePoll = this.lastResume = null;
    this.detailPending = this.detailNotice = this.refreshNotice = this.state.notice = '';
    this.recordError = this.stopRequested = this.refreshing = this.saving = this.state.loading = false;
    this.deviceInfoAt = 0;
    this.deviceSearch = this.preview = '';
    this.draft = null; this.builderValues = {};
    this.captureDraft = {}; this.interfaces = {}; this.observers = null;
    this.state.deviceInfo = {};
    this.state.settings = {};
    this.state.policy = {};
    this.clearRecords(true);
    this.render();
  };
  App.prototype.pollCapture = function (resume) {
    var self = this, doc = scope.document;
    if (!this.active || !this.canWrite || this.state.tab !== 'capture' || (doc && doc.hidden) ||
        this.state.loading || this.refreshing || this.saving || this.detailPending || this.capturePoll) return;
    // Restoring a page from the browser cache can dispatch both events.
    if (resume && this.lastResume !== null && Date.now() - this.lastResume < 250) return;
    if (resume) this.lastResume = Date.now();
    // A failed settings load needs the full view. Even when capture is off,
    // another session may enable it. Recheck status without touching drafts.
    var request = this.capturePoll = this.failed ? this.refresh() : this.readDetails();
    var done = function () { if (self.capturePoll === request) self.capturePoll = null; };
    request.then(done, done);
    return request;
  };
  App.prototype.openAccess = function (type, key) {
    var s = this.state;
    if (!this.active || !this.canWrite || this.failed || s.loading ||
        !['overview', 'services'].includes(s.tab)) return;
    var traffic = M.traffic(s.status, s.catalog, undefined, s.deviceInfo);
    var categories = traffic.categories.filter(function (x) { return !x.unknown; });
    var c = { type: type, key: key, epoch: String(s.status.device_epoch || ''), interface: s.status.interface,
      phase: 'loading', query: '', rows: [], request: 0 };
    if (type === 'device') {
      c.item = traffic.devices.find(function (x) { return deviceKey(x) === key; });
    } else if (type === 'service') {
      c.id = key;
      c.item = traffic.apps.find(function (x) { return String(x.id) === key; });
    } else if (type === 'unknown') {
      c.item = traffic.categories.find(function (x) { return x.unknown; });
    } else if (type === 'category') {
      c.category = key;
      c.item = categories.find(function (x) { return x.name === key; });
    } else if (type === 'other' && categories.length > 6) {
      c.categories = categories.slice(6).map(function (x) { return x.name; });
      c.item = { name: '其他已识别类别', value: categories.slice(6).reduce(function (sum, x) { return sum + x.value; },
        typeof BigInt === 'function' ? BigInt(0) : 0) };
    } else if (type === 'otherApps') {
      var rest = traffic.apps.filter(function (x) { return x.value > 0; }).slice(6);
      if (!rest.length) return;
      c.ids = rest.map(function (x) { return x.id; });
      c.item = { name: '其他已识别应用', value: rest.reduce(function (sum, x) { return sum + x.value; },
        typeof BigInt === 'function' ? BigInt(0) : 0) };
    }
    if (!c.item) return;
    if (s.status.history && s.status.history.enabled === true && s.status.detail_paging) c.period = '24h';
    // Pause replacement of the page while the dialog is open. Status probes
    // still revoke access promptly, without resetting the search or scroll.
    ++this.refreshId;
    this.refreshing = false;
    this.discardAccess();
    s.detailContext = c;
    if (type === 'device') s.selectedDeviceKey = key;
    this.render();
    return this.readAccess();
  };
  App.prototype.resetAccess = function (c, phase) {
    if (this.state.detailContext !== c) return;
    this.cancelPages();
    c.page = null;
    ++c.request;
    if (phase !== 'loading') {
      if (c.timer) clearTimeout(c.timer);
      c.timer = null;
      c.until = 0;
      c.query = '';
    }
    c.addresses = null;
    c.range = c.history = c.visits = null;
    c.rows = [];
    c.available = 0;
    c.evicted = 0;
    c.message = '';
    c.phase = phase;
    this.paintAccess();
  };
  App.prototype.accessStatus = function (c, status, started) {
    var self = this, left = lease(status), phase;
    if (!this.canWrite || !status || left === null) phase = 'error';
    else if (this.stopRequested || this.detailPending) phase = 'error';
    else if (!left) phase = 'off';
    else if (c.period && (!status.history || status.history.enabled !== true || status.detail_paging !== true))
      phase = 'changed';
    else if (c.epoch !== String(status.device_epoch || '') || c.interface !== status.interface ||
        (c.detailEpoch != null && c.detailEpoch !== status.detail_epoch)) phase = 'changed';
    else if (status.mode === 'count' && c.type !== 'device') phase = 'count';
    if (phase) { this.resetAccess(c, phase); return false; }
    c.detailEpoch = status.detail_epoch;
    // A slower second reply can shorten, never extend, the original lease.
    c.until = Math.min(c.until || Infinity, started + left * 1000);
    var delay = c.until - Date.now();
    if (delay <= 0) { this.resetAccess(c, 'expired'); return false; }
    if (c.timer) clearTimeout(c.timer);
    c.timer = setTimeout(function () { self.resetAccess(c, 'expired'); }, delay);
    return true;
  };
  App.prototype.checkAccess = async function () {
    var c = this.state.detailContext;
    if (!c || !this.canWrite || c.phase !== 'ready') return;
    var request = c.request, started = Date.now(), status;
    try { status = await this.call('status'); } catch (e) { status = null; }
    if (!this.active || this.state.detailContext !== c || request !== c.request ||
        !this.accessStatus(c, status, started) || !c.period || c.type !== 'device') return;
    var info;
    try { info = await this.call('devices'); } catch (e) { info = {}; }
    if (!this.active || this.state.detailContext !== c || request !== c.request) return;
    var checked = M.deviceAddresses(M.traffic(status, this.state.catalog, undefined, info), c.item.key, info);
    if (Array.from(c.addresses).some(function (ip) { return !checked.addresses.has(ip); }))
      this.resetAccess(c, 'unlinked');
  };
  App.prototype.readHistory = function (c, period, hour) {
    if (!c || this.state.detailContext !== c || !c.period || !this.canWrite ||
        !['today', '24h', '7d', 'hours'].includes(period)) return;
    if (period === 'hours') {
      if (!c.history || !c.history.rows.some(function (row) { return row.hour === hour; })) return;
      c.hour = hour;
    } else {
      c.period = period;
      c.hour = null;
    }
    c.query = '';
    c.page = null;
    return this.readAccess();
  };
  App.prototype.historyDrill = function (c, key) {
    if (!c || c.phase !== 'ready' || !c.history || this.state.detailContext !== c || !this.canWrite) return;
    if (key === 'back') {
      if (!c.drill) return;
      c.rankMode = c.drill.type === 'category' ? 'categories' : 'apps';
      c.drill = c.drill.parent || null;
    } else {
      var row = historyRanks(c, this.state.catalog).find(function (x) { return x.key === key; });
      if (!row || !row.filter) return;
      c.drill = Object.assign({ name: row.name, parent: c.drill || null }, row.filter);
      c.rankMode = 'apps';
    }
    c.query = '';
    c.page = null;
    return this.readAccess();
  };
  function timeLabel(stamp) {
    if (!stamp) return '—';
    var date = new Date(stamp * 1000);
    function two(n) { return String(n).padStart(2, '0'); }
    return two(date.getMonth() + 1) + '/' + two(date.getDate()) + ' ' + two(date.getHours()) + ':' + two(date.getMinutes());
  }
  function spanLabel(first, last) {
    return first ? timeLabel(first) + ' – ' + timeLabel(last) : '未覆盖';
  }
  function rankSwitcher(name, mode) {
    return '<div class="fl-switch-row" role="group" aria-label="统计维度">' +
      [['categories', '类别'], ['apps', '应用']].map(function (item) {
        return '<button type="button" data-fl-action="' + name + '-' + item[0] +
          '" aria-pressed="' + (mode === item[0]) + '">' + item[1] + '</button>';
      }).join('') + '</div>';
  }
  var tallyNumber = typeof BigInt === 'function' ? BigInt : Number;
  function historyBytes(row) { return tallyNumber(row.up) + tallyNumber(row.down); }
  function historyRanks(c, catalog) {
    var h = c.history, view = c.drill || c;
    var addresses = view.type === 'service' || view.type === 'unknown';
    var byCategory = !addresses && c.rankMode === 'categories';
    var entries = Array.isArray(catalog && catalog.services) ? catalog.services : [];
    var byId = new Map(entries.filter(Boolean).map(function (x) { return [String(x.id), x]; }));
    var groups = new Map();
    (addresses ? h.clients_rank : h.services).forEach(function (row) {
      var app = byId.get(String(row.id)), category = app && app.category || '未分类应用';
      var name = addresses ? row.client : !row.id ? '未识别' :
        byCategory ? category : app && app.name || '#' + row.id;
      var key = addresses ? 'ip:' + row.client :
        byCategory && row.id ? 'category:' + category : 'id:' + row.id;
      if (!groups.has(key)) {
        var filter = addresses ? null : !row.id ? { type: 'unknown' } :
          byCategory ? { type: 'category', category: category } : { type: 'service', id: row.id };
        groups.set(key, { key: key, name: name, filter: filter, item: !byCategory && app,
          value: tallyNumber(0), up: tallyNumber(0), down: tallyNumber(0), flows: tallyNumber(0),
          first: row.first, last: row.last });
      }
      var group = groups.get(key);
      group.value += historyBytes(row);
      group.up += tallyNumber(row.up);
      group.down += tallyNumber(row.down);
      group.flows += tallyNumber(row.flows);
      group.first = Math.min(group.first, row.first);
      group.last = Math.max(group.last, row.last);
    });
    return Array.from(groups.values()).sort(function (a, b) {
      return a.value === b.value ? a.name.localeCompare(b.name) : a.value > b.value ? -1 : 1;
    });
  }
  function historyTraffic(row, base) {
    var width = percentage(historyBytes(row), base);
    return '<span class="fl-history-traffic"><b>' + esc(trafficValue(historyBytes(row))) +
      '</b><small><span class="fl-rank-down">↓ ' + esc(trafficValue(row.down)) +
      '</span> <span class="fl-rank-up">↑ ' + esc(trafficValue(row.up)) + '</span></small>' +
      '<span class="fl-history-bar"><i style="width:' + width.toFixed(3) + '%"></i></span></span>';
  }
  App.prototype.historyPanel = function (c) {
    var h = c.history, self = this, view = c.drill || c;
    if (!h) return '';
    var addresses = view.type === 'service' || view.type === 'unknown';
    var allowMode = !c.drill && ['device', 'other', 'otherApps'].includes(c.type);
    var buttons = [['today', '今天'], ['24h', '近 24 小时'], ['7d', '近 7 天']].map(function (p) {
      return '<button type="button" data-fl-history-period="' + p[0] +
        '" aria-pressed="' + (c.period === p[0] && !c.hour) + '">' + p[1] + '</button>';
    }).join('');
    var bound = c.drill ? '<button type="button" class="fl-history-back" data-fl-history-service="back">‹ ' +
      esc(c.drill.parent ? c.drill.parent.name : c.item.name || '返回') + '</button> / ' + esc(c.drill.name) : '';
    var coverage = h.covered_from ? spanLabel(h.covered_from, h.covered_until - 1) : '未覆盖所选时段';
    var total = h.total, sum = historyBytes(total);
    var totals = [['时段流量', trafficValue(sum)], ['下载', trafficValue(total.down)],
      ['上传', trafficValue(total.up)], ['新增连接', num(total.flows)]].map(function (item) {
        return '<div><span>' + item[0] + '</span><b>' + esc(item[1]) + '</b></div>';
      }).join('');
    var ranks = historyRanks(c, this.state.catalog);
    var list = ranks.map(function (row) {
      var tag = row.filter ? 'button' : 'div';
      return '<' + tag + ' class="fl-history-rank"' +
        (row.filter ? ' type="button" data-fl-history-service="' + esc(row.key) + '"' : '') + '>' +
        (row.item ? appIcon(row.item, self.opts.iconOptions) : '') +
        '<span class="fl-history-name"><b title="' + esc(row.name) + '">' + esc(row.name) + '</b>' +
        '<small>' + esc(spanLabel(row.first, row.last)) + ' · ' + num(row.flows) + ' 条</small></span>' +
        historyTraffic(row, sum) + '</' + tag + '>';
    }).join('');
    var high = h.rows.reduce(function (max, row) { return Math.max(max, asNumber(historyBytes(row))); }, 0);
    var hours = h.rows.slice().reverse().map(function (row) {
      var tag = c.hour ? 'div' : 'button';
      return '<' + tag + ' class="fl-history-hour"' +
        (c.hour ? '' : ' type="button" data-fl-history-hour="' + row.hour + '"') +
        '><span class="fl-history-name"><b>' + esc(timeLabel(row.hour)) + '</b><small>' +
        num(row.flows) + ' 条新增连接</small></span>' + historyTraffic(row, high) + '</' + tag + '>';
    }).join('');
    var mode = c.rankMode || 'apps';
    var partial = addresses ? h.clients_partial : h.services_partial;
    var ranking = addresses ? '客户端排行' : mode === 'categories' ? '类别排行' : '应用排行';
    var hint = partial ? '<div class="fl-history-warning">仅返回流量排名靠前的' +
      (addresses ? '客户端地址' : '应用，分类合计可能偏低') + '。</div>' : '';
    return '<section class="fl-history-panel" aria-label="分时流量统计">' +
      '<div class="fl-history-toolbar"><b>分时统计</b><div class="fl-switch-row" role="group" aria-label="时间范围">' +
      buttons + '</div></div>' + (bound ? '<div class="fl-history-bound">' + bound + '</div>' : '') +
      (c.hour ? '<div class="fl-history-bound">' + esc(spanLabel(c.hour, c.hour + 3600)) + '</div>' : '') +
      '<div class="fl-history-total">' + totals + '</div>' +
      '<p class="fl-history-note">' + (h.partial ? '<span class="fl-history-warning">部分历史 · </span>' : '') +
      '实际覆盖 ' + esc(coverage) + (h.evicted ? ' · 丢失 ' + num(h.evicted) + ' 项汇总' : '') +
      (total.first ? ' · 首末活动 ' + esc(spanLabel(total.first, total.last)) : '') + '</p>' +
      '<div class="fl-history-columns"><div><div class="fl-history-toolbar"><b>分时流量</b>' +
      '<small>仅显示有记录的小时</small></div><div class="fl-history-hours">' +
      (hours || empty('该时段暂无活动')) + '</div></div>' +
      '<div><div class="fl-history-toolbar"><b>' + ranking + '</b>' +
      (allowMode ? rankSwitcher('history', mode) : '<small>' + num(ranks.length) + ' 项</small>') +
      '</div>' + hint + '<div class="fl-history-ranks">' + (list || empty('该时段暂无排行')) + '</div></div></div>' +
      this.historyVisitRows(c) + '</section>';
  };
  App.prototype.historyVisitRows = function (c) {
    var v = c.visits, catalog = this.state.catalog || {}, info = this.state.deviceInfo || {};
    if (!v) return '';
    var byId = new Map((catalog.services || []).filter(Boolean).map(function (x) { return [String(x.id), x]; }));
    var body = v.rows.map(function (row) {
      var item = byId.get(String(row.id)), name = row.id ? item && item.name || '#' + row.id : '未识别';
      var iface = row.ifindex ? ' · ' + ((info.interfaces || {})[row.ifindex] || '#' + row.ifindex) : '';
      return '<div class="fl-history-visit"><span><b>' + esc(row.host) + '</b><small>' +
        esc(row.dst + ' · TCP/' + row.port + ' · ' + evidence(row.evidence)) + '</small></span>' +
        '<span><b>' + esc(name) + '</b><small>' + esc((row.client.includes(':') ? '[' + row.client + ']' : row.client) + ':' + row.sport + iface) +
        '</small></span><time>' + esc(recordTime(row.last)) + '</time></div>';
    }).join('');
    return '<div class="fl-history-visits"><div class="fl-history-toolbar"><b>域名访问历史</b>' +
      '<small>本页 ' + num(v.rows.length) + ' 条 · 全网保留 ' + num(v.total) + ' / ' + num(v.capacity) + ' 条</small></div>' +
      '<p class="fl-history-note">' + (v.partial ? '<span class="fl-history-warning">部分历史 · </span>' : '') +
      '同一连接的 HTTP Host 与 TLS SNI · ' +
      esc(v.covered_from ? spanLabel(v.covered_from, v.covered_until - 1) : '未覆盖所选时段') +
      (v.evicted ? ' · 全网已覆盖 ' + num(v.evicted) + ' 条' : '') + '</p>' +
      (v.gap ? '<p class="fl-history-warning">翻页期间有记录被覆盖，仍可查看保留的条目。</p>' : '') +
      '<div class="fl-history-visit-list">' + (body || empty('该时段没有可见的同流域名')) + '</div>' +
      (v.index || v.next ? '<div class="fl-actions fl-history-pages"><span>第 ' + num(v.index + 1) +
      ' 页</span><button type="button" class="fl-button" data-fl-action="history-prev"' +
      (v.index ? '' : ' disabled') + '>上一页</button><button type="button" class="fl-button" data-fl-action="history-more"' +
      (v.next ? '' : ' disabled') + '>下一页</button></div>' : '') + '</div>';
  };
  function historyRequest(c, catalog) {
    var f = M.pageFilters('all', '', c, catalog);
    return { period: c.hour ? 'hours' : c.period, since: c.hour || 0, until: c.hour ? c.hour + 3600 : 0,
      scope: f[0], ids: f[1], clients: f[2] };
  }
  function historyArguments(q) { return [q.period, q.since, q.until, q.scope, q.ids, q.clients]; }
  App.prototype.readAccess = async function (format, direction) {
    var self = this, s = this.state, c = s.detailContext;
    if (!c || !this.active || !this.canWrite || this.failed) return;
    if (format && (c.phase !== 'ready' || Date.now() >= c.until)) {
      if (c.phase === 'ready') this.resetAccess(c, 'expired');
      return;
    }
    this.cancelPages();
    if (c.page && c.phase === 'ready') { ++c.request; c.message = ''; }
    else this.resetAccess(c, 'loading');
    var request = c.request, started = Date.now();
    var current = function () {
      if (!self.active || s.detailContext !== c || request !== c.request) return false;
      if (!self.canWrite) { self.refresh(); return false; }
      return true;
    };
    try {
      var status = await this.call('status');
      if (!current() || !this.accessStatus(c, status, started)) return;
      if (c.type === 'device') {
        // Recheck ownership on demand, independently of the dashboard cache.
        // Only addresses common to both views can belong to this selection.
        var prior = M.deviceAddresses(M.traffic(s.status, s.catalog, undefined, s.deviceInfo), c.item.key, s.deviceInfo);
        if (!prior.addresses.size) { this.resetAccess(c, 'unlinked'); return; }
        var info = await this.call('devices');
        if (!current()) return;
        var latest = M.deviceAddresses(M.traffic(status, s.catalog, undefined, info), c.item.key, info);
        var addresses = new Set(Array.from(prior.addresses).filter(function (ip) { return latest.addresses.has(ip); }));
        if (c.history && Array.from(c.addresses).some(function (ip) { return !addresses.has(ip); })) {
          this.resetAccess(c, 'unlinked'); return;
        }
        if (!c.history) c.addresses = addresses;
        if (!c.addresses.size) { this.resetAccess(c, 'unlinked'); return; }
        c.partial = c.addresses.size < c.item.addressRows.length;
      }
      if (Date.now() >= c.until) { this.resetAccess(c, 'expired'); return; }
      var paged = status.detail_paging === true;
      var history = c.history, visits = c.visits, more = direction === 'visits' || direction === 'visitBack';
      if (c.period && (!history || more)) {
        var q = historyRequest(c, s.catalog);
        if (!history) {
          history = await this.call('history', historyArguments(q));
          if (!current()) return;
          if (!M.historyResult(history, q, status)) throw Error('无法确认分时汇总。');
          c.range = [history.since, history.until];
        }
        if (Date.now() >= c.until) { this.resetAccess(c, 'expired'); return; }
        // Keep pages in this dialog only. A cursor is consumed once, and
        // returning to an earlier page never gives it a different selection.
        var pages = more ? visits.pages : [];
        var index = more ? visits.index + (direction === 'visits' ? 1 : -1) : 0;
        if (index < 0 || (more && index === pages.length && !visits.next)) return;
        if (!pages[index]) {
          var cursor = more ? visits.next : '';
          q = Object.assign({}, q, { period: 'hours', since: history.since, until: history.until });
          var eventPage = await this.call('visits', historyArguments(q).concat(cursor));
          if (!current()) return;
          if (!M.visitsResult(eventPage, q, status, c, s.catalog) ||
              (eventPage.next && pages.some(function (x) { return x.next === eventPage.next; })))
            throw Error('无法确认域名记录。');
          if (more) {
            var earlier = visits.rows[visits.rows.length - 1], first = eventPage.rows[0];
            if (visits.capacity !== eventPage.capacity || !earlier ||
                (first && (first.seq.length > earlier.seq.length ||
                (first.seq.length === earlier.seq.length && first.seq >= earlier.seq))))
              throw Error('域名记录窗口已变化。');
          }
          pages = pages.concat(eventPage);
        }
        visits = Object.assign({}, pages[index], { pages: pages, index: index });
      }
      var data = more ? c.page : paged ? await this.pageWindow(status, c, direction, format, current, c.until) :
        await this.call('records');
      if (!current()) return;
      if (!data || !Array.isArray(data.rows)) throw new Error('Missing rows');
      // Discard records outside this scope before storing or rendering any
      // private data. A second status read catches a stop or restart in flight.
      var selected = paged ? data.rows : M.detailRows(data.rows, c, s.catalog);
      if (paged && c.type === 'device') {
        var verified = await this.call('devices');
        if (!current()) return;
        var checked = M.deviceAddresses(M.traffic(status, s.catalog, undefined, verified), c.item.key, verified);
        if (Array.from(c.addresses).some(function (ip) { return !checked.addresses.has(ip); })) {
          this.resetAccess(c, 'unlinked'); return;
        }
      }
      started = Date.now();
      status = await this.call('status');
      if (!current() || !this.accessStatus(c, status, started)) return;
      if (paged && !data.warning && !sameWindow(status, data)) { this.resetAccess(c, 'changed'); return; }
      if (paged && format) {
        if (data.warning) c.message = data.warning;
        else if (data.gap) c.message = '导出期间有记录被覆盖，已取消导出。请刷新后重试。';
        else if (data.download.length) this.downloadRows(data.download, format);
        else c.message = '当前筛选没有可导出的记录。';
      } else {
        c.history = history;
        c.visits = visits;
        c.rows = selected;
        c.available = paged ? data.total : data.rows.length;
        c.evicted = data.evicted;
        c.page = paged ? data : null;
        c.phase = 'ready';
        if (format) {
          var rows = M.matchRecords(c.rows, 'all', c.query);
          if (rows.length) this.downloadRows(rows, format);
          else c.message = '当前筛选没有可导出的记录。';
        }
      }
      this.paintAccess();
    } catch (e) {
      if (current()) this.resetAccess(c, 'error');
    }
  };
  // Optional read methods were added independently of the core status RPC.
  // A missing method must not interrupt accounting or be treated as zero.
  App.prototype.optionalStatus = function (method) {
    return this.call(method).then(function (value) {
      return value && value.supported === true ? value : { supported: false };
    }).catch(function () { return { supported: false, failed: true }; });
  };
  App.prototype.cancelRuleWatch = function () {
    this.clearRuleUpload();
    if (this.rulePoll) clearTimeout(this.rulePoll);
    this.rulePoll = null;
    this.ruleReadAt = 0;
    this.rulePending = this.ruleError = '';
    ++this.ruleEpoch;
  };
  function ruleHex(data) {
    return Array.from(data, function (n) { return ('0' + n.toString(16)).slice(-2); }).join('');
  }
  function ruleFileBuffer(file) {
    if (file.arrayBuffer) return file.arrayBuffer();
    return new Promise(function (resolve, reject) {
      var reader = new scope.FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = reader.onabort = reject;
      reader.readAsArrayBuffer(file);
    });
  }
  App.prototype.clearRuleUpload = function (message) {
    if (this.ruleUpload.timer) clearTimeout(this.ruleUpload.timer);
    this.ruleUpload.bytes = null;
    this.ruleUpload = message ? { phase: 'error', message: message } : { phase: 'idle' };
    if (this.rulePending === 'upload' || this.rulePending === 'install') this.rulePending = '';
  };
  App.prototype.canUploadRules = function () {
    var info = this.ruleInfo;
    return this.active && this.canWrite && !this.failed && !this.state.loading && this.state.tab === 'rules' &&
      info && info.supported === true && info.upload_supported === true && info.busy === false &&
      typeof this.api.rule_upload === 'function' && !this.rulePending && !this.rulePoll;
  };
  App.prototype.selectRuleFile = async function (input) {
    var file = input.files && input.files[0];
    input.value = '';
    if (!file || !this.canUploadRules() || !['idle', 'error'].includes(this.ruleUpload.phase)) return;
    var up = this.ruleUpload = { phase: 'reading', name: file.name, size: file.size };
    if (!/\.flb$/i.test(file.name || '')) this.clearRuleUpload('请选择签名规则包 flowloom.flb。');
    else if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > M.ruleBundleMax)
      this.clearRuleUpload('文件为空或超过 ' + num(M.ruleBundleMax) + ' 字节。');
    this.render();
    if (up !== this.ruleUpload) return;
    try {
      var raw = new Uint8Array(await ruleFileBuffer(file));
      if (up !== this.ruleUpload) return;
      var meta = M.ruleBundle(raw);
      if (!meta || raw.length !== up.size) this.clearRuleUpload('规则包格式或长度不符，请选择完整的 flowloom.flb。');
      else {
        // HTTP LuCI often has getRandomValues but no subtle digest. Only
        // the router's validated image digest authorizes confirmation.
        if (scope.crypto && scope.crypto.subtle) {
          try { up.hash = ruleHex(new Uint8Array(await scope.crypto.subtle.digest('SHA-256', raw))); }
          catch (_) { up.hash = ''; }
          if (up !== this.ruleUpload) return;
        }
        if (!up.hash && typeof M.sha256Hex === 'function') up.hash = M.sha256Hex(raw);
        up.bytes = raw; up.meta = meta; up.phase = 'selected';
      }
    } catch (_) {
      if (up !== this.ruleUpload) return;
      this.clearRuleUpload('无法读取规则包，请重新选择。');
    }
    this.render();
  };
  App.prototype.uploadRules = async function (install) {
    var up = this.ruleUpload;
    if (!this.canUploadRules() || up.phase !== (install ? 'ready' : 'selected')) return;
    if (install) {
      if (!M.rulePreview(this.ruleInfo, up) || up.until <= Date.now()) {
        this.clearRuleUpload('预检结果已变化或过期，请重新上传。'); this.render(); return;
      }
      var question = '确认安装 v' + up.meta.version + ' 的 ' + num(up.meta.count) + ' 条规则？\n' +
        '路由器只接受签名有效的规则包。安装会短暂重载规则，失败时会尝试恢复原规则。\n' +
        '本次操作不连接外网，不修改网络、DNS、策略路由或硬件卸载设置。';
      if (!scope.confirm(question)) { this.clearRuleUpload(); this.render(); return; }
      if (up !== this.ruleUpload || !this.canUploadRules()) return;
      if (Date.now() >= up.until) {
        this.clearRuleUpload('预检已过期，请重新上传。'); this.render(); return;
      }
      clearTimeout(up.timer);
    } else {
      if (!up.bytes || !scope.crypto || !scope.crypto.getRandomValues) {
        this.clearRuleUpload('浏览器无法生成随机上传标识，请使用新版浏览器。'); this.render(); return;
      }
      up.session = ruleHex(scope.crypto.getRandomValues(new Uint8Array(16)));
      up.offset = 0;
    }
    var epoch = ++this.ruleEpoch;
    up.phase = install ? 'installing' : 'uploading';
    this.rulePending = install ? 'install' : 'upload';
    this.ruleError = ''; this.render();
    // The only empty chunk is the explicit second-stage confirmation. A
    // final data chunk only requests verification; never retry it implicitly.
    var error = install ? '未确认安装任务是否提交，请刷新核对当前版本。' : '上传失败，请检查管理员权限并重新选择规则包。';
    try {
      do {
        var end = Math.min(up.size, up.offset + M.ruleChunk);
        var data = install ? '' : ruleHex(up.bytes.subarray(up.offset, end));
        var r = await this.call('rule_upload', [up.session, up.offset, up.size, data]);
        if (up !== this.ruleUpload || epoch !== this.ruleEpoch) return;
        if (!r || r.ok !== true || r.next !== end || r.submitted !== (end === up.size)) {
          if (r && r.ok === false && typeof r.message === 'string') error = r.message.slice(0, 160);
          throw new Error();
        }
        up.offset = end;
        var bar = this.root.querySelector('[data-fl-upload-progress]');
        if (bar) bar.value = end;
      } while (up.offset < up.size);
      up.bytes = null;
      if (!install) up.phase = 'prechecking';
      this.rulePending = '';
    } catch (_) {
      if (up !== this.ruleUpload || epoch !== this.ruleEpoch) return;
      this.clearRuleUpload(error);
    }
    this.render();
    return this.refresh(true);
  };
  App.prototype.syncRuleUpload = function (info, started) {
    var up = this.ruleUpload, self = this;
    if (['idle', 'error'].includes(up.phase)) return;
    if (info.upload_supported !== true) return this.clearRuleUpload();
    if (info.busy === true && ((up.phase === 'installing' && info.action === 'install') ||
        (up.phase === 'prechecking' && info.action === 'upload'))) return;
    if (up.phase === 'installing') {
      if (info.action === 'install' && (info.result === 'error' ||
          (info.result === 'success' && info.version === up.meta.version))) return this.clearRuleUpload();
      return this.clearRuleUpload('未确认安装结果，请刷新核对当前版本。');
    }
    if (info.busy === true) return this.clearRuleUpload('另一个规则任务已开始，请稍后重新选择。');
    if (!['ready', 'prechecking'].includes(up.phase)) return;
    if (!M.rulePreview(info, up)) {
      return this.clearRuleUpload(info.result === 'error' ? '预检未通过，无法安装。' : '预检结果已变化或过期，请重新上传。');
    }
    up.phase = 'ready';
    up.until = Math.min(up.until || Infinity, started + info.upload.left * 1000);
    if (up.timer) clearTimeout(up.timer);
    up.timer = setTimeout(function () {
      if (self.ruleUpload !== up || up.phase !== 'ready') return;
      self.clearRuleUpload('预检已过期，请重新上传。'); self.render();
    }, Math.max(0, up.until - Date.now()));
  };
  // The worker performs verification asynchronously. Only its status needs
  // fast polling, and only while this page and the current session survive.
  App.prototype.watchRules = function () {
    if (this.rulePoll || !this.active || this.privateRevoked || this.state.tab !== 'rules' ||
        !this.ruleInfo || this.ruleInfo.busy !== true) return;
    var self = this, epoch = this.ruleEpoch;
    this.rulePoll = setTimeout(async function () {
      if (epoch !== self.ruleEpoch) return;
      if (scope.document && scope.document.hidden) {
        self.rulePoll = null;
        return; // Normal visible-page polling resumes the job.
      }
      var info = await self.optionalStatus('rule_status');
      if (!self.active || epoch !== self.ruleEpoch || self.state.tab !== 'rules') return;
      self.rulePoll = null;
      self.ruleInfo = info;
      self.ruleReadAt = Date.now();
      if (info.busy === true) {
        self.watchRules();
        return;
      }
      self.rulePending = '';
      self.ruleReadAt = 0;
      await self.refresh(true);
    }, 1800);
  };
  // A worker can exit after switching the daemon but before persisting the
  // selection. Keep the button and the action guard on the same decision.
  function ruleRecovery(status, info) {
    var rules = status.rules || {}, warning = '';
    if (rules.reload_error)
      warning = '引擎重新加载规则失败。';
    else if (status.online && rules.version != null && info.version != null && rules.version !== info.version)
      warning = '引擎正在使用 v' + num(rules.version) + '，与本地所选 v' + num(info.version) + ' 不一致。';
    return {
      warning: warning,
      canRestore: info.source !== 'builtin' || info.auto === true || info.result === 'error' || !!warning
    };
  }
  App.prototype.updateRules = async function (action) {
    var info = this.ruleInfo;
    if (!this.active || !this.canWrite || this.failed || this.refreshing || this.state.tab !== 'rules' ||
        !['idle', 'error'].includes(this.ruleUpload.phase) ||
        !info || !info.supported || this.rulePending || this.rulePoll || info.busy === true ||
        typeof this.api.rule_update !== 'function' ||
        !['check', 'apply', 'auto_on', 'auto_off', 'restore'].includes(action)) return;
    if (action === 'apply' && info.available !== true) return;
    if ((action === 'auto_on' && info.auto) || (action === 'auto_off' && !info.auto)) return;
    if (action === 'restore' && (!ruleRecovery(this.state.status, info).canRestore ||
        !scope.confirm('恢复内置规则并暂停自动更新？'))) return;
    if (action === 'auto_on' && !scope.confirm('允许路由器每天联网检查并自动应用通过验证的规则？')) return;
    var epoch = ++this.ruleEpoch;
    this.rulePending = action;
    this.clearRuleUpload();
    this.ruleError = '';
    this.render();
    var result;
    try { result = await this.call('rule_update', [action]); }
    catch (e) { result = { ok: false, message: '未确认任务提交结果，请刷新后核对。' }; }
    if (!this.active || epoch !== this.ruleEpoch || !this.canWrite || this.state.tab !== 'rules') return;
    this.rulePending = '';
    if (!result || result.ok !== true)
      this.ruleError = String(result && result.message || '未能提交规则更新，请稍后重试。');
    // A fast worker may already have finished. Force a fresh catalogue even
    // when restoring a rule set with the same number of services.
    return this.refresh(true);
  };
  App.prototype.refresh = function (force) {
    var self = this;
    if (!this.active) return Promise.resolve();
    if (this.privateRevoked && this.writeAllowed) {
      this.privateRevoked = false;
      this.state.loading = true;
    }
    if (this.state.detailContext) return this.checkAccess();
    if (!this.canWrite && privatePage(this.page)) {
      this.state.loading = false;
      this.refreshing = false;
      this.render();
      return Promise.resolve();
    }
    this.refreshing = true;
    if ((this.state.tab === 'rules' || this.state.tab === 'capture') && this.root.querySelector) {
      var progress = this.root.querySelector('[data-fl-refreshing]');
      if (progress) progress.textContent = '正在刷新';
      if (this.state.tab === 'capture') this.paintSettings();
    }
    var id = ++this.refreshId, detail = this.detailId, tab = this.state.tab, httpId = this.httpId;
    var started = Date.now(), status, inventoryChanged, traceId = this.traceId;
    var epoch = this.ruleEpoch;
    var needsRules = tab === 'rules' && !this.rulePending && !this.rulePoll &&
      (force === true || !this.ruleInfo || this.ruleInfo.busy === true ||
        started < this.ruleReadAt || started - this.ruleReadAt >= 45000 || !this.ruleReadAt);
    var needsWan = tab === 'overview' && (force === true || !this.wan ||
      started < this.wanReadAt || started - this.wanReadAt >= 30000);
    var needsCatalog = !this.page || tab === 'overview' || tab === 'services' || tab === 'rules' || tab === 'routes';
    var needsDevices = this.canWrite && (!this.page || tab === 'overview' || tab === 'services' || tab === 'capture');
    var needsSettings = this.canWrite && (!this.page || tab === 'unknown' || tab === 'capture');
    var needsInterfaces = this.canWrite && tab === 'capture';
    var needsPolicy = this.canWrite && (!this.page || tab === 'routes' || tab === 'capture');
    return this.call('status').then(function (snapshot) {
      if (!self.active || id !== self.refreshId) return;
      status = normalize(snapshot);
      var oldRules = self.state.status.rules, rules = status.rules;
      var cached = force !== true && self.page && rules && oldRules && oldRules.version === rules.version &&
        oldRules.generation === rules.generation &&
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
        needsInterfaces ? self.fetchInterfaces() : null,
        needsPolicy ? self.call('policy').catch(function () {
          return { error: '无法读取策略状态，请检查策略服务和权限' };
        }) : null,
        needsDevices && currentEpoch && !cachedDevices ? self.call('devices').then(function (info) {
          if (!info || String(info.device_epoch || '') !== currentEpoch ||
              (info.interface && info.interface !== status.interface) || !Array.isArray(info.devices)) return null;
          return { snapshot: info, fetchedAt: Date.now() };
        }).catch(function () { return null; }) : null,
        needsWan ? self.optionalStatus('wan_status') : null,
        needsRules ? self.optionalStatus('rule_status') : null
      ]);
    }).then(function (a) {
      if (!self.active || id !== self.refreshId) return;
      if (self.detailPending || detail !== self.detailId)
        status = Object.assign({}, status, { detail_left: self.state.status.detail_left || 0 });
      if (inventoryChanged) {
        self.state.selectedDeviceKey = '';
        self.state.deviceInfo = {};
      }
      self.state.status = status; self.state.catalog = normalize(a[0]);
      if (a[5]) { self.wan = a[5]; self.wanReadAt = started; }
      if (a[6] && epoch === self.ruleEpoch) {
        self.ruleInfo = a[6]; self.ruleReadAt = started;
        self.syncRuleUpload(a[6], started);
        self.watchRules();
      }
      if (needsSettings) {
        self.state.settings = normalize(a[1]);
        Object.keys(self.captureDraft).forEach(function (key) {
          if (key !== 'interface' && self.captureDraft[key] === self.state.settings[key]) delete self.captureDraft[key];
        });
      }
      if (needsInterfaces && a[2]) {
        self.interfaces = a[2].legacy || {};
        self.observers = a[2].observed || null;
        if (self.captureDraft.interface === self.savedInterfaces()) delete self.captureDraft.interface;
      }
      // Keep the last valid, same-run inventory on a transient error. A retry
      // on the next poll must not be suppressed by a cache hit or a rejection.
      if (needsDevices && a[4]) {
        self.state.deviceInfo = a[4].snapshot;
        self.deviceInfoAt = a[4].fetchedAt;
      }
      if (needsPolicy) {
        self.state.policy = normalize(a[3]);
        if (typeof self.state.policy.installed === 'boolean') {
          var capabilities = self.state.status.capabilities || {};
          self.state.status.capabilities = Object.assign({}, capabilities, { policy: self.state.policy.installed });
        }
      }
      var first = self.state.loading;
      self.state.loading = false;
      self.refreshing = false;
      if (self.failed) {
        self.failed = false;
        if (self.state.notice === self.refreshNotice) self.state.notice = '';
        self.refreshNotice = '';
      }
      // Resolve the current status before drawing the view. Otherwise a
      // manual refresh can paint a stale warning or a misleading "closed".
      var reading;
      if (detail === self.detailId && (self.state.tab === 'unknown' || self.state.tab === 'capture'))
        reading = self.readDetails(false, null, { status: status, started: started, httpId: httpId, traceId: traceId });
      if (first || self.state.tab === tab) self.render(!inventoryChanged);
      self.startPolling();
      return reading;
    }).catch(function (e) {
      if (!self.active || id !== self.refreshId) return;
      self.failed = true;
      self.clearRuleUpload();
      self.resetHttp();
      self.resetTrace();
      self.refreshing = false;
      self.state.loading = false;
      self.refreshNotice = self.state.notice = '读取失败：' + (e.message || e);
      if (detail === self.detailId) self.clearRecords(true);
      if (self.state.tab === 'capture') self.startPolling();
      self.render();
    });
  };
  App.prototype.startPolling = function () {
    if (this.timer || this.page === 'routes') return;
    var self = this;
    this.timer = setInterval(function () {
      if (!self.active || self.privateRevoked || (typeof document !== 'undefined' && document.hidden)) return;
      if (['overview', 'services', 'rules'].indexOf(self.state.tab) >= 0) {
        if (!self.refreshing && !self.rulePending && !self.rulePoll) self.refresh();
      }
      else if (self.state.tab === 'unknown') {
        if (!self.pagingJob && !self.searchTimer && !self.readingDetails) self.readDetails(false, null, null, 'poll');
      }
      else if (self.state.tab === 'capture') self.pollCapture();
    }, this.page === 'overview' ? 5000 : 15000);
  };
  App.prototype.action = function (name) {
    var self = this, s = this.state, permission = this.permissionId;
    if (name === 'dismiss-notice') {
      s.notice = '';
      var notice = this.root.querySelector('[data-fl-notice]');
      if (notice) { notice.textContent = ''; notice.hidden = true; }
      return;
    }
    if (name === 'refresh') {
      if (s.tab === 'rules') this.ruleError = '';
      return s.tab === 'unknown' && !this.failed && this.canWrite ? this.readDetails() : this.refresh(true);
    }
    if (name.indexOf('http-') === 0) return this.httpAction(name.slice(5));
    if (name.indexOf('trace-') === 0) return this.traceAction(name.slice(6));
    if (s.tab === 'rules' && (name === 'rule-prev' || name === 'rule-next')) {
      this.rulePage += name === 'rule-next' ? 1 : -1;
      return this.renderRuleCatalogBody('[data-fl-action="' + name + '"]');
    }
    if ((name === 'share-apps' || name === 'share-categories') && s.tab === 'overview' && !s.detailContext) {
      this.shareMode = name.slice(6);
      this.render();
      var toggle = this.root.querySelector('[data-fl-action="' + name + '"]');
      if (toggle) toggle.focus({ preventScroll: true });
      return;
    }
    if (!this.canWrite || (this.failed && !(name === 'capture-stop' && this.stopRequested))) return;
    if (name === 'rule-pick' && this.canUploadRules()) {
      var file = this.root.querySelector('[data-fl-rule-upload]');
      if (file) {
        // A periodic render can detach this input while the chooser is open.
        file.onchange = function (event) {
          event.stopPropagation();
          this.selectRuleFile(file);
        }.bind(this);
        file.click();
      }
      return;
    }
    if (name === 'rule-cancel' && s.tab === 'rules' && this.ruleUpload.phase !== 'installing') {
      this.clearRuleUpload();
      this.render();
      return;
    }
    if (name === 'rule-upload' || name === 'rule-install') return this.uploadRules(name === 'rule-install');
    if (name.indexOf('rule-') === 0) return this.updateRules(name.slice(5));
    if (name === 'access-refresh') {
      if (s.detailContext && s.detailContext.period) s.detailContext.page = null;
      return this.readAccess();
    }
    if ((name === 'history-more' || name === 'history-prev') && s.detailContext && s.detailContext.visits)
      return this.readAccess(null, name === 'history-prev' ? 'visitBack' : 'visits');
    if ((name === 'history-apps' || name === 'history-categories') && s.detailContext && s.detailContext.history) {
      s.detailContext.rankMode = name.slice(8);
      this.paintAccess();
      return;
    }
    if (name === 'access-next' || name === 'access-prev') return this.readAccess(null, name.slice(7));
    if ((name === 'page-next' || name === 'page-prev') && s.tab === 'unknown')
      return this.readDetails(false, null, null, name.slice(5));
    if (name === 'access-csv' || name === 'access-ndjson') return this.readAccess(name.slice(7));
    if (this.page) {
      if (name.indexOf('route-') === 0 || name === 'policy-build') {
        if (this.page !== 'routes' || s.policy.installed !== true) return;
      } else if (name.indexOf('export') === 0 ? this.page !== 'unknown' : this.page !== 'capture') return;
    }
    if (name === 'export' || name === 'export-ndjson') {
      if (this.canExport()) return this.readDetails(name === 'export' ? 'csv' : 'ndjson');
      return;
    }
    if (name === 'capture-start' || name === 'capture-stop') return this.setDetail(name === 'capture-start');
    if (name === 'configure') return this.saveSettings();
    if (name === 'reset-settings' && !this.saving) {
      this.captureDraft = {};
      s.notice = '';
      this.render(); return;
    }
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
        if (!self.active || permission !== self.permissionId) return;
        s.notice = r && r.message || (r && r.ok ? '已完成' : '策略操作失败');
        self.preview = r && r.ok === true && name === 'route-plan' && self.draft === config ? r.preview || '' : '';
        // Monitor startup can fail after policy activation. Refresh either way.
        if (name === 'route-apply') return self.refresh();
        self.render();
      });
    }
    if (name === 'route-stop') {
      if (!window.confirm('确认停止 FlowLoom 接管？')) return;
      return this.call('route', ['stop', '']).then(function (r) {
        if (!self.active || permission !== self.permissionId) return;
        s.notice = r && r.message || (r && r.ok ? '已停止' : '停止接管失败');
        self.preview = ''; return self.refresh();
      });
    }
  };
  App.prototype.clearRecords = function (forgetSearch) {
    this.cancelPages();
    this.readingDetails = false;
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null; this.expires = 0;
    this.state.records = {};
    if (forgetSearch) {
      this.recordSearch = '';
      var input = this.root.querySelector && this.root.querySelector('[data-fl-record-search]');
      if (input) input.value = '';
    }
    this.state.status = Object.assign({}, this.state.status, { detail_left: 0, detail_count: 0, detail_epoch: '' });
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
      if (panel) {
        var focused = scope.document && scope.document.activeElement;
        var action = focused && !focused.disabled && panel.contains && panel.contains(focused) &&
          focused.getAttribute('data-fl-action');
        panel.innerHTML = this.detailPanel();
        if (action === 'capture-start' || action === 'capture-stop') {
          var button = panel.querySelector('[data-fl-action="' + action + '"]');
          // Starting and renewing use the same action but different consent.
          if (button && !button.disabled && button.textContent === focused.textContent)
            button.focus({ preventScroll: true });
        }
      }
      this.paintSettings();
    }
  };
  App.prototype.detailFailure = function (message, uncertain) {
    this.detailPending = '';
    this.clearRecords(true);
    // Clearing the browser cache is not confirmation that the daemon stopped.
    this.recordError = uncertain !== false;
    this.detailNotice = this.state.notice = message;
    this.paintDetails();
  };
  App.prototype.setDetail = function (start) {
    if (!this.active || !this.canWrite || this.detailPending || this.saving || this.state.loading ||
        (this.failed && !this.stopRequested) ||
        (start && (this.recordError || this.stopRequested || !this.state.settings.enabled))) return;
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
  App.prototype.readDetails = function (download, retries, initial, direction) {
    if (!this.active || !this.canWrite || (this.detailPending && retries == null)) return;
    this.cancelPages();
    this.readingDetails = true;
    var self = this, id = ++this.detailId, started = initial ? initial.started : Date.now();
    var httpId = initial ? initial.httpId : this.httpId;
    var traceId = initial ? initial.traceId : this.traceId;
    var current = function () {
      if (!self.active || self.detailId !== id) return false;
      if (!self.canWrite) {
        self.clearRecords(true);
        self.state.settings = {};
        self.render();
        return false;
      }
      return true;
    };
    var accept = function (status) {
      if (!current()) return;
      if (self.state.tab === 'capture' && httpId === self.httpId && !self.http.op) {
        self.syncHttp(status, started);
        if (!initial) self.paintHttp();
      }
      if (self.state.tab === 'capture' && traceId === self.traceId && !self.trace.op)
        self.syncTrace(status, started, !initial);
      var left = lease(status);
      if (status) {
        self.state.status.detail_error = status.detail_error;
        self.state.status.detail_capacity = status.detail_capacity;
        self.state.status.detail_paging = status.detail_paging;
      }
      if (left && !self.state.settings.enabled) left = null;
      if (left === 0 && self.detailPending === 'start' && status.detail_error === 'memory')
        return self.detailFailure('可用内存不足，未开启明细。识别引擎可继续运行。', false);
      if (self.detailPending && (left == null || (left > 0) !== (self.detailPending === 'start'))) {
        if (!retries) return self.detailFailure('核心尚未确认明细操作，请检查服务状态并重试。');
        self.confirmTimer = setTimeout(function () {
          self.confirmTimer = null;
          if (current()) self.readDetails(false, retries - 1);
        }, 700);
        return;
      }
      if (left === 0) self.stopRequested = false;
      var uncertain = left === null || self.stopRequested;
      if (self.detailNotice && (!uncertain || !self.recordError)) {
        if (self.state.notice === self.detailNotice) self.state.notice = '';
        self.detailNotice = '';
      }
      self.recordError = uncertain;
      if (self.detailPending) {
        self.detailNotice = self.state.notice = left > 0 ? '已开启明细' : '已停止并清空明细';
        self.detailPending = '';
      }
      if (!left || self.stopRequested) {
        self.clearRecords(true);
        if (download) self.detailNotice = self.state.notice = '无法确认明细仍在采集中，已取消导出。';
        self.paintDetails();
        return;
      }
      var until = started + left * 1000;
      var fetchRecords = self.state.tab === 'unknown';
      var previous = self.state.records, paged = status.detail_paging === true;
      if (fetchRecords && previous.epoch && !sameWindow(status, previous)) {
        return self.detailFailure('明细窗口已变化，请刷新后重新筛选。', false);
      }
      // Never jump to the newest rows while a reader is browsing older
      // pages. A status-only poll still invalidates an expired window.
      if (direction === 'poll') {
        if (previous.epoch && (previous.cursor || previous.warning || previous.gap)) return;
        direction = '';
      }
      if (until <= Date.now()) return self.detailFailure('明细已到期，缓存已清空。', false);
      var rows = !fetchRecords ? Promise.resolve({}) : paged ?
        self.pageWindow(status, null, direction, download, current, until) : self.call('records');
      return rows.then(async function (records) {
        if (!current()) return;
        // A stop, restart or interface change can race the records request.
        // Check again before using any private data, including downloads.
        if (fetchRecords) {
          var checkedAt = Date.now(), verified = await self.call('status');
          if (!current()) return;
          var verifiedLeft = lease(verified);
          if (!verifiedLeft || self.stopRequested || self.detailPending ||
              verified.device_epoch !== status.device_epoch || verified.interface !== status.interface ||
              verified.detail_epoch !== status.detail_epoch || verified.detail_paging !== status.detail_paging) {
            return self.detailFailure(verifiedLeft === 0 ? '明细已停止，缓存已清空。' :
              '明细状态已变化，缓存已清空。', verifiedLeft !== 0);
          }
          until = Math.min(until, checkedAt + verifiedLeft * 1000);
        }
        var delay = until - Date.now();
        if (delay <= 0) return self.detailFailure('明细已到期，缓存已清空。', false);
        self.clearRecords();
        self.state.status = Object.assign({}, self.state.status, status);
        self.state.status.detail_left = Math.ceil(delay / 1000);
        self.expires = until;
        self.expiryTimer = setTimeout(function () {
          ++self.detailId;
          self.detailFailure('明细已到期，缓存已清空。', false);
        }, delay);
        if (fetchRecords && self.state.tab === 'unknown') {
          if (!records || !Array.isArray(records.rows)) throw new Error('缺少明细记录');
          if (paged && download) {
            self.state.records = previous;
            if (records.warning) self.detailNotice = self.state.notice = records.warning;
            else if (records.gap) self.detailNotice = self.state.notice = '导出期间有记录被覆盖，已取消导出。请刷新后重试。';
            else if (!records.download.length) self.detailNotice = self.state.notice = '当前筛选没有可导出的记录。';
            else if (self.canExport()) self.downloadRows(records.download, download);
          } else {
            self.state.records = normalize(records);
            if (download) self.exportRows(download);
          }
        }
        self.paintDetails();
      });
    };
    var snapshot = initial ? Promise.resolve(accept(initial.status)) : this.call('status').then(accept);
    return snapshot.catch(function (e) {
      if (current() && self.state.tab === 'capture' && httpId === self.httpId) {
        self.resetHttp('无法确认诊断状态，请刷新');
        self.paintHttp();
      }
      if (current() && self.state.tab === 'capture' && traceId === self.traceId) {
        self.resetTrace('无法确认诊断状态，请刷新');
        self.paintTrace();
      }
      if (current()) self.detailFailure('无法确认明细状态：' + (e.message || e), true);
    }).finally(function () {
      if (current()) self.readingDetails = false;
    });
  };
  App.prototype.settingStatus = function () {
    if (this.saving) return '保存中';
    if (this.state.loading || this.refreshing) return '正在读取';
    if (this.failed) return '读取失败';
    return Object.keys(this.captureDraft).length ? '有未保存的更改' : '已同步';
  };
  App.prototype.captureValues = function () {
    var values = Object.assign({}, this.state.settings, { interface: this.savedInterfaces() }, this.captureDraft);
    if (!(this.state.status.capabilities || {}).policy) values.learning = !!this.state.settings.learning;
    if (interfaceNames(values.interface).length > 1) values.learning = false;
    return values;
  };
  App.prototype.fetchInterfaces = function () {
    var self = this;
    function legacy() {
      return self.call('interfaces').then(function (rows) { return { legacy: rows }; }).catch(function () { return {}; });
    }
    if (typeof this.api.observerInterfaces !== 'function') return legacy();
    return this.call('observerInterfaces').then(function (snapshot) {
      if (snapshot && [1, 4].includes(snapshot.max) && Array.isArray(snapshot.devices) &&
          Array.isArray(snapshot.recommended) && Array.isArray(snapshot.conflicts)) return { observed: snapshot };
      return legacy();
    }, legacy);
  };
  App.prototype.savedInterfaces = function () {
    var settings = this.state.settings;
    if (this.observers && settings.interface_default === true && !settings.interface)
      return this.observers.recommended.filter(validIface).slice(0, this.observers.max).join(',');
    return settings.interface || '';
  };
  App.prototype.validInterfaces = function (name, enabled) {
    if (enabled === false && this.state.settings.enabled && name === this.state.settings.interface) return true;
    // Fail closed if a multi-interface installation cannot verify overlap.
    if (!this.observers) return this.state.settings.interface_default == null && validIface(name);
    return observerChoices(this.observers, name).valid;
  };
  App.prototype.interfaceHelp = function (name) {
    if (this.observers) return observerChoices(this.observers, name).hint;
    if (this.state.settings.interface_default != null) return '无法读取接口关系，请刷新后重试。';
    var rows = observerInterfaces(this.interfaces, name, this.state.settings.interface);
    if (rows.some(function (x) { return x.missing; })) {
      return rows.length > 1 ? '列表中未找到此接口，已保留所选项。' : '接口列表暂不可用，已保留所选项。';
    }
    return rows.length ? '通常选择连接局域网设备的网桥。' : '未找到可选接口，请刷新后重试。';
  };
  function choiceCaption(choices) {
    return '<span>' + esc(choices.selected.join('、') || '请选择观察接口') + '</span><small>' +
      num(choices.count) + ' / ' + num(choices.max) + '</small>';
  }
  function learningHelp(multiple, installed) {
    return multiple ? '选择单个观察接口后可用。' : installed ? '供分流模块为后续连接选路。' : '需要安装可选分流模块。';
  }
  App.prototype.interfacePicker = function (name, busy) {
    var choices = observerChoices(this.observers, name);
    var list = choices.rows.map(function (row) {
      return '<label><input type="checkbox" data-fl-observer value="' + esc(row.name) + '"' +
        (row.checked ? ' checked' : '') + (row.disabled || busy ? ' disabled' : '') + '>' +
        '<span><b>' + esc(row.name) + '</b><small>' + esc(row.label) + '</small></span>' +
        '<small data-fl-conflict>' + esc(row.reason) + '</small></label>';
    }).join('');
    return '<div class="fl-setting fl-select-setting fl-observers"><span><b>观察接口</b>' +
      '<small id="fl-interface-help" aria-live="polite">' + esc(choices.hint) + '</small></span>' +
      '<details><summary aria-label="选择观察接口" aria-describedby="fl-interface-help">' +
      '<span data-fl-picked>' + choiceCaption(choices) + '</span></summary>' +
      '<div role="group" aria-label="观察接口列表">' + (list || empty('暂无可选接口')) + '</div></details></div>';
  };
  App.prototype.paintSettings = function () {
    if (!this.root.querySelector || this.state.tab !== 'capture') return;
    var settings = this.captureValues(), dirty = Object.keys(this.captureDraft).length > 0;
    var busy = this.state.loading || this.failed || this.refreshing || this.saving;
    var status = this.root.querySelector('[data-fl-refreshing]');
    if (status) status.textContent = this.settingStatus();
    var hint = this.root.querySelector('#fl-interface-help');
    if (hint && !this.state.loading) hint.textContent = this.interfaceHelp(settings.interface);
    var multiple = interfaceNames(settings.interface).length > 1;
    var explanation = this.root.querySelector('#fl-learning-help');
    if (explanation) explanation.textContent = learningHelp(multiple, (this.state.status.capabilities || {}).policy);
    var picked = this.root.querySelector('[data-fl-picked]');
    if (this.observers && picked) {
      var choices = observerChoices(this.observers, settings.interface);
      picked.innerHTML = choiceCaption(choices);
      this.root.querySelectorAll('[data-fl-observer]').forEach(function (el) {
        var row = choices.rows.find(function (item) { return item.name === el.value; });
        el.disabled = busy || !row || row.disabled;
        if (!row) return;
        el.checked = row.checked;
        el.parentElement.querySelector('[data-fl-conflict]').textContent = row.reason;
      });
    }
    var budget = M.detailBudget(this.state.settings, this.state.status, settings.detail_rows);
    var budgetHint = this.root.querySelector('[data-fl-budget]');
    if (budgetHint) budgetHint.innerHTML = this.budgetSummary(budget);
    var windowHint = this.root.querySelector('[data-fl-retention]');
    if (windowHint) windowHint.innerHTML = this.retentionSummary(budget);
    var save = this.root.querySelector('[data-fl-action="configure"]');
    if (save) save.disabled = !!(busy || !dirty || !budget.allowed || this.detailPending || this.http.op || this.trace.op || !this.validInterfaces(settings.interface, settings.enabled));
    var reset = this.root.querySelector('[data-fl-action="reset-settings"]');
    if (reset) reset.disabled = !!(busy || !dirty);
    this.root.querySelectorAll('[data-fl-setting]').forEach(function (el) {
      var key = el.getAttribute('data-fl-setting');
      if (key === 'learning') el.checked = settings.learning === true;
      el.disabled = !!(busy || (key === 'detail_rows' && !budget.supported) || (key === 'learning' && multiple) ||
        ((key === 'learning' || key === 'http') && settings.mode === 'count'));
    });
  };
  App.prototype.saveSettings = function () {
    if (!this.active || this.state.tab !== 'capture' || !this.canWrite || this.failed || this.saving ||
        this.refreshing || this.state.loading || this.detailPending || this.http.op || this.trace.op || !Object.keys(this.captureDraft).length) return;
    var self = this, v = this.captureValues(), permission = this.permissionId;
    var budget = M.detailBudget(this.state.settings, this.state.status, v.detail_rows);
    if (!budget.allowed) {
      this.state.notice = '所选容量超过当前上限，请选择自动或较小的容量。';
      this.paintDetails(); return;
    }
    if (!this.validInterfaces(v.interface, v.enabled) || !['tiny', 'small', 'medium', 'large'].includes(v.profile) ||
        !['count', 'observe'].includes(v.mode)) {
      this.state.notice = '请检查观察接口、资源档位与模式。';
      this.paintDetails(); return;
    }
    this.saving = true;
    this.resetHttp();
    this.paintHttp();
    this.resetTrace();
    this.paintTrace();
    ++this.detailId;
    this.clearRecords(true);
    this.state.notice = '';
    this.paintDetails();
    var args = [!!v.enabled, v.interface, v.profile, v.mode, !!v.learning, !!v.http];
    if (budget.supported) args.push(v.detail_rows);
    return this.call('configure', args)
      .then(function (r) {
        if (!self.active || permission !== self.permissionId) return;
        if (r && r.ok === true) {
          self.captureDraft = {};
          self.state.notice = r.message || '设置已保存';
        } else self.state.notice = '设置失败：' + (r && r.message || '请检查设置');
      }, function (e) {
        if (!self.active || permission !== self.permissionId) return;
        self.state.notice = '保存失败：' + (e.message || e);
      }).then(function () {
        if (!self.active || permission !== self.permissionId) return;
        self.saving = false;
        // The backend may have committed settings before a restart failed.
        // Re-read both settings and detail availability after every reply.
        return self.refresh();
      });
  };
  App.prototype.canExport = function () {
    return this.active && this.canWrite && !this.failed && !this.recordError &&
      !this.detailPending && !this.stopRequested && Date.now() < this.expires;
  };
  App.prototype.exportRows = function (format) {
    if (!this.canExport()) return;
    var rows = M.matchRecords ? M.matchRecords((this.state.records || {}).rows || [], this.recordMode, this.recordSearch) : ((this.state.records || {}).rows || []);
    if (!rows.length) { this.state.notice = '当前筛选没有可导出的记录。'; return; }
    this.downloadRows(rows, format);
  };
  App.prototype.downloadRows = function (rows, format) {
    var extension = format === 'ndjson' ? 'ndjson' : 'csv';
    var mime = extension === 'ndjson' ? 'application/x-ndjson' : 'text/csv';
    var blob = new Blob([M.serialize(rows, extension)], { type: mime + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'flowloom-records.' + extension;
    a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };
  App.prototype.refreshButton = function () {
    return '<button type="button" class="fl-icon-button" data-fl-action="refresh" aria-label="刷新" title="刷新">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 5v6h-6M20 11a8 8 0 1 0-2 6"/></svg></button>';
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
  App.prototype.render = function (sameInventory) {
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
        '</div><div class="fl-header-actions">' + this.refreshButton() + '</div></header>';
    } else if (readonly && privatePage(this.page)) {
      reason = '此页面需要应用识别管理权限。';
    } else if (!this.state.loading && this.page === 'routes' && this.state.policy.installed !== true) {
      reason = this.state.policy.error || '未检测到可选分流模块。请安装 flowloom-policy 后刷新。';
    }
    var body;
    if (this.opts.iconOptions) {
      this.opts.iconOptions.firmware = this.state.catalog.firmware_icons === true;
      this.opts.iconOptions.official = this.state.catalog.official_icons === true;
    }
    if (this.state.loading && (!this.page || this.page === 'overview')) body = this.overview(true);
    else if (!reason && (this.state.tab === 'rules' || this.state.tab === 'capture')) body = this.renderTab();
    else if (reason || this.failed) body = (!this.page || this.page === 'overview') ? this.overview(false, true) :
      this.heading('FlowLoom', reason || '暂时无法读取本机数据，请刷新重试。');
    else body = this.renderTab();
    // Read focus immediately before replacement. The user may have moved
    // elsewhere while awaiting the RPC, and ranks can change between polls.
    var focused = typeof document !== 'undefined' && document.activeElement;
    if (focused && !this.root.contains(focused)) focused = null;
    var restoreAccess = sameInventory && s.online === true && !readonly && !this.state.detailContext && focused &&
      focused.matches('[data-fl-access][tabindex]') &&
      !focused.matches('[data-fl-access="device"][data-fl-access-key^="row:"]');
    var restoreChart = focused && focused.matches && focused.matches('[data-fl-chart]') ?
      Number(focused.getAttribute('aria-valuenow')) : null;
    var restoreSearch = focused && focused.matches && focused.matches('[data-fl-device-search]');
    var cursor = restoreSearch && [focused.selectionStart, focused.selectionEnd];
    var restoreRuleSearch = focused && focused.matches && focused.matches('[data-fl-rule-search]');
    var ruleCursor = restoreRuleSearch && [focused.selectionStart, focused.selectionEnd];
    var restoreCategory = focused && focused.matches && focused.matches('[data-fl-rule-category]');
    var restoreRulePage = focused && focused.matches && focused.matches('[data-fl-rule-page]');
    var restoreReason = focused && focused.matches && focused.matches('[data-fl-reason-group]') &&
      focused.getAttribute('data-fl-reason-group');
    var ruleAction = focused && focused.matches && focused.matches('[data-fl-action^="rule-"]') &&
      focused.getAttribute('data-fl-action');
    var restoreUpdate = focused && focused.matches && focused.matches('[data-fl-update-status]');
    var wanFocus = focused && focused.matches && focused.matches('[data-fl-wan-toggle]');
    var gapList = this.root.querySelector && this.root.querySelector('[data-fl-gaps]');
    var gapScroll = gapList ? gapList.scrollTop : 0;
    var protocols = this.root.querySelector && this.root.querySelector('[data-fl-protocols]');
    var protocolScroll = protocols ? protocols.scrollTop : 0;
    var ruleCatalog = this.root.querySelector && this.root.querySelector('[data-fl-rule-catalog]');
    var ruleScroll = ruleCatalog ? ruleCatalog.scrollTop : 0;
    if (!readonly && this.state.detailContext) body += this.accessDialog();
    this.root.innerHTML = '<div class="fl-shell' + (this.page ? ' fl-native' : '') + '">' + header + nav +
      '<main class="fl-main"><div class="fl-feedback"><div class="fl-notice" data-fl-notice role="status"' +
      (this.state.notice ? '' : ' hidden') + '>' + esc(this.state.notice) + '</div>' +
      '<button type="button" class="fl-icon-button" data-fl-action="dismiss-notice" data-fl-notice-close ' +
      'aria-label="关闭提示">×</button></div>' + body + '</main><div class="fl-footer">FlowLoom 0.1 · 本地快照 · ' +
      (readonly ? '只读会话 · ' : '') + '快照年龄 ' + esc(duration(s.age)) + '</div></div>';
    if (this.state.tab === 'overview') {
      this.bindChart(restoreChart);
      var wanToggle = wanFocus && this.root.querySelector('[data-fl-wan-toggle]');
      if (wanToggle) wanToggle.focus({ preventScroll: true });
    }
    if (this.state.tab === 'services' && this.root.querySelector) {
      this.filterDeviceList();
      var search = restoreSearch && this.root.querySelector('[data-fl-device-search]');
      if (search) {
        search.focus({ preventScroll: true });
        search.setSelectionRange(cursor[0], cursor[1]);
      }
    }
    if (this.state.tab === 'rules' && this.root.querySelector) {
      var ruleInput = restoreRuleSearch && this.root.querySelector('[data-fl-rule-search]');
      if (ruleInput && ruleInput.focus) {
        ruleInput.focus({ preventScroll: true });
        if (ruleInput.setSelectionRange) ruleInput.setSelectionRange(ruleCursor[0], ruleCursor[1]);
      }
      var category = restoreCategory && this.root.querySelector('[data-fl-rule-category]');
      if (category && category.focus) category.focus({ preventScroll: true });
      var pagePicker = restoreRulePage && this.root.querySelector('[data-fl-rule-page]');
      if (pagePicker && pagePicker.focus) pagePicker.focus({ preventScroll: true });
      var group = restoreReason && this.root.querySelector('[data-fl-reason-group="' + restoreReason + '"]');
      if (group && group.focus) group.focus({ preventScroll: true });
      if (ruleAction || restoreUpdate) {
        var button = ruleAction && this.root.querySelector('[data-fl-action="' + ruleAction + '"]');
        if (!button || button.disabled) button = this.root.querySelector('[data-fl-update-status]');
        if (button) button.focus({ preventScroll: true });
      }
      var nextGaps = this.root.querySelector('[data-fl-gaps]');
      if (nextGaps) nextGaps.scrollTop = gapScroll;
      var nextProtocols = this.root.querySelector('[data-fl-protocols]');
      if (nextProtocols) {
        nextProtocols.scrollTop = protocolScroll;
        if (protocols && focused === protocols) nextProtocols.focus({ preventScroll: true });
      }
      var nextRuleCatalog = this.root.querySelector('[data-fl-rule-catalog]');
      if (nextRuleCatalog) {
        nextRuleCatalog.scrollTop = ruleScroll;
        if (ruleCatalog && focused === ruleCatalog) nextRuleCatalog.focus({ preventScroll: true });
      }
    }
    if (restoreAccess)
      focusAccess(this.root, focused.getAttribute('data-fl-access'), focused.getAttribute('data-fl-access-key'));
    if (this.state.detailContext) {
      var dialog = this.root.querySelector('[data-fl-access-dialog]');
      if (dialog) {
        dialog.addEventListener('cancel', function (event) {
          event.preventDefault();
          self.closeAccess();
        });
        // The browser's top layer is independent of transformed LuCI themes.
        if (dialog.showModal) dialog.showModal();
        else {
          dialog.setAttribute('open', '');
          dialog.querySelector('[data-fl-access-close]').focus({ preventScroll: true });
        }
      }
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
  // Draw only the lines in SVG. The separate HTML axes keep the same type
  // size on a phone and a desktop, while the plot fills the available area.
  var chartAge = function (ms) {
    if (ms <= 0) return '现在';
    return ms < 1000 ? Math.round(ms) + ' 毫秒前' : Number((ms / 1000).toFixed(1)) + ' 秒前';
  };
  var chartDescription = function (p) {
    return chartAge(p[0]) + '，下载 ' + rate(p[2]) + '，上传 ' + rate(p[1]);
  };
  App.prototype.trafficChart = function (s) {
    var points = !this.failed && M.rates ? M.rates(s) : [];
    var end = points.length - 1, latest = points[end];
    if (end < 1) {
      var status = this.failed ? '速率数据暂不可用，请刷新重试' : this.state.loading ? '正在读取速率' :
        s.online === true ? '等待连续速率数据' : '引擎离线，暂无实时速率';
      return card('实时流量', '<div class="fl-chart-placeholder"><span class="' +
        (this.state.loading ? 'fl-skeleton' : 'fl-chart-idle') + '"></span><small>' +
        esc(status) + '</small></div>', 'fl-chart-card');
    }
    var span = points[0][0], peak = 1;
    points.forEach(function (p) { peak = Math.max(peak, p[1], p[2]); });
    var units = ['B/s', 'KiB/s', 'MiB/s', 'GiB/s', 'TiB/s', 'PiB/s', 'EiB/s'];
    var unit = 0, divisor = 1;
    while (peak >= divisor * 1024 && unit < units.length - 1) { divisor *= 1024; ++unit; }
    var max = Math.ceil(peak / divisor / 2) * 2;
    var yLabels = [4, 3, 2, 1, 0].map(function (i) {
      return '<span>' + max * i / 4 + '</span>';
    }).join('');
    var xLabels = [4, 3, 2, 1, 0].map(function (i) {
      return '<span style="left:' + (100 - i * 25) + '%">' + chartAge(span * i / 4) + '</span>';
    }).join('');
    var line = function (column, name) {
      var d = points.map(function (p, i) {
        var x = 1000 * (1 - p[0] / span), y = 200 * (1 - p[column] / divisor / max);
        return (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
      }).join(' ');
      return '<path class="fl-chart-fill ' + name + '" d="' + d + ' L1000 200 H0 Z"/>' +
        '<path class="fl-chart-line ' + name + '" d="' + d + '"/>';
    };
    var grid = [0, 50, 100, 150, 200].map(function (y) {
      return '<path d="M0 ' + y + ' H1000" class="fl-chart-grid"/>';
    }).join('');
    var svg = '<svg class="fl-chart" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">' +
      grid + line(2, 'download') + line(1, 'upload') + '</svg>';
    var legend = '<div class="fl-chart-legend"><span class="fl-chart-key download">↓ 下载 <b data-fl-down>' +
      esc(rate(latest[2])) + '</b></span><span class="fl-chart-key upload">↑ 上传 <b data-fl-up>' +
      esc(rate(latest[1])) + '</b></span><span class="fl-chart-scale">' + units[unit] + '</span></div>';
    return card('实时流量 <small data-fl-chart-time>最近 ' + Number((span / 1000).toFixed(1)) + ' 秒</small>',
      legend + '<div class="fl-chart-frame"><div class="fl-chart-y" aria-hidden="true">' + yLabels +
      '</div><div class="fl-chart-plot" role="slider" tabindex="0" data-fl-chart aria-label="查看上传和下载速率" ' +
      'aria-valuemin="0" aria-valuemax="' + end + '" aria-valuenow="' + end + '" aria-valuetext="' +
      esc(chartDescription(latest)) + '">' + svg + '<div class="fl-chart-cursor" hidden></div>' +
      '<div class="fl-chart-x" aria-hidden="true">' + xLabels + '</div></div></div>', 'fl-chart-card');
  };
  App.prototype.bindChart = function (restore) {
    var plot = this.root.querySelector && this.root.querySelector('[data-fl-chart]');
    if (!plot || !plot.addEventListener) return;
    var points = M.rates(this.state.status), end = points.length - 1;
    if (end < 1) return;
    var panel = plot.closest('.fl-chart-card'), caption = panel.querySelector('[data-fl-chart-time]');
    var down = panel.querySelector('[data-fl-down]'), up = panel.querySelector('[data-fl-up]');
    var cursor = plot.querySelector('.fl-chart-cursor'), title = caption.textContent;
    var index = end;
    function select(i, reset) {
      index = Math.max(0, Math.min(end, i));
      var p = points[index];
      cursor.hidden = !!reset;
      cursor.style.left = 100 * (1 - p[0] / points[0][0]) + '%';
      caption.textContent = reset ? title : chartAge(p[0]);
      down.textContent = rate(p[2]);
      up.textContent = rate(p[1]);
      plot.setAttribute('aria-valuenow', index);
      plot.setAttribute('aria-valuetext', chartDescription(p));
    }
    function inspect(e) {
      var rect = plot.getBoundingClientRect(), age = points[0][0] * (1 - (e.clientX - rect.left) / rect.width);
      var nearest = 0;
      for (var i = 1; i <= end; ++i)
        if (Math.abs(points[i][0] - age) <= Math.abs(points[nearest][0] - age)) nearest = i;
      if (nearest !== index || cursor.hidden) select(nearest);
    }
    plot.addEventListener('pointermove', inspect);
    plot.addEventListener('pointerdown', inspect);
    plot.addEventListener('pointerleave', function (e) { if (e.pointerType !== 'touch') select(end, true); });
    plot.addEventListener('blur', function () { select(end, true); });
    plot.addEventListener('keydown', function (e) {
      var keys = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, ArrowDown: index - 1,
        Home: 0, End: end, Escape: end };
      if (!Object.prototype.hasOwnProperty.call(keys, e.key)) return;
      e.preventDefault();
      select(keys[e.key], e.key === 'Escape');
    });
    if (restore != null) {
      plot.focus({ preventScroll: true });
      select(restore, restore >= end);
    }
  };
  App.prototype.categoryBars = function (traffic, loading) {
    var apps = this.shareMode === 'apps';
    function panel(center, segments, legend) {
      var svg = '<svg class="fl-donut-svg" viewBox="12 12 116 116" aria-hidden="true">' +
        '<circle cx="70" cy="70" r="48" fill="none" stroke="var(--fl-line)" stroke-width="14"></circle>' +
        segments + '</svg>';
      return card('<span>' + (apps ? '应用流量占比' : '应用类别占比') + ' <small>本次运行</small></span>' +
        rankSwitcher('share', apps ? 'apps' : 'categories'), '<div class="fl-donut-layout"><div class="fl-donut">' +
        '<div class="fl-donut-center">' + center + '</div>' + svg + '</div>' + legend + '</div>', 'fl-category-card');
    }
    if (loading) return panel(skeleton(), '', '<div class="fl-donut-legend" aria-hidden="true">' +
      [55, 72, 42, 60, 74, 44, 55, 68].map(function (width) {
        return '<div class="fl-donut-item"><i></i>' + skeleton(width + '%') + skeleton('36px') + '</div>';
      }).join('') + '</div>');
    if (!traffic || !traffic.matched) return panel('—', '', empty('核心还没有提供可核对的应用账目'));
    if (traffic.countOnly) return panel('—', '', empty('当前为仅计数模式，不采集应用分类'));
    if (!traffic.categories.length) return panel('0 B', '', empty('暂无已分类流量'));
    var colors = ['#1777cf', '#49bbec', '#f49a17', '#ec5356', '#ac5ed5', '#28ad72', '#6076d4'];
    var knownItems = apps ? traffic.apps.filter(function (x) { return x.value > 0; }) :
      traffic.categories.filter(function (x) { return !x.unknown; });
    var unknownItem = traffic.categories.find(function (x) { return x.unknown; });
    var items = knownItems.slice(0, 6);
    if (unknownItem) items.push(unknownItem);
    // Sort the anonymous bucket alongside individual categories by bytes.
    // Leave the aggregated tail last, exactly as in the detail filter.
    items.sort(function (a, b) { return a.value === b.value ? 0 : a.value < b.value ? 1 : -1; });
    if (knownItems.length > 6) {
      var rest = knownItems.slice(6).reduce(function (sum, x) { return sum + x.value; }, typeof BigInt === 'function' ? BigInt(0) : 0);
      items.push({ name: '其他已识别', value: rest, other: true });
    }
    var total = traffic.total, clickable = this.canWrite && !this.failed && this.state.status.online === true;
    var offset = 0;
    var segments = items.map(function (x, i) {
      var pct = percentage(x.value, total);
      var label = pct < 0.1 ? '<0.1%' : pct >= 99.95 && items.length > 1 ? '>99.9%' :
        Number(pct.toFixed(1)) + '%';
      var color = x.other ? '#92969f' : colors[i];
      var type = x.other ? (apps ? 'otherApps' : 'other') : x.unknown ? 'unknown' : apps ? 'service' : 'category';
      var key = type === 'service' ? x.id : x.name;
      var trigger = clickable ? accessTrigger(type, key, x.name + '，' + label + '，' + trafficValue(x.value) + '，') : '';
      // Never round an arc up to a minimum size. A tiny slice still has
      // a full-size keyboard and pointer target in the legend.
      var circle = '<circle class="fl-donut-segment"' + (clickable ? ' data-fl-access="' + type +
        '" data-fl-access-key="' + esc(key) + '" aria-hidden="true"' : '') +
        ' cx="70" cy="70" r="48" pathLength="100" fill="none" stroke="' + color +
        '" stroke-width="14" stroke-linecap="butt" stroke-dasharray="' + pct + ' 100" stroke-dashoffset="-' + offset + '"></circle>';
      offset += pct;
      return { html: circle, item: x, label: label, trigger: trigger, color: color };
    });
    var legend = segments.map(function (x) {
      var item = x.item;
      return '<div class="fl-donut-item"' + x.trigger + ' title="' + esc(item.name + ' · ' + trafficValue(item.value)) +
        '"><i style="--fl-bar:' + x.color + '"></i><span>' + esc(item.name) + '</span><b>' + esc(x.label) + '</b></div>';
    }).join('');
    return panel('<span>总流量</span><strong>' + esc(trafficValue(total)) + '</strong>',
      segments.map(function (x) { return x.html; }).join(''), '<div class="fl-donut-legend">' + legend + '</div>');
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
      var icon = device ? deviceIcon(x, this.opts.iconOptions) : appIcon({ id: x.id, name: x.name, category: x.category }, this.opts.iconOptions);
      var selectable = !this.canWrite || this.failed ? '' : device ?
        ' data-fl-device="' + esc(deviceKey(x)) + '"' + accessTrigger('device', deviceKey(x), '设备 ' + name + ' ') :
        accessTrigger('service', x.id, '应用 ' + name + ' ');
      var direction = '<span class="fl-rank-direction"><span class="fl-rank-down">↓ ' + esc(trafficValue(x.down)) + '</span><span class="fl-rank-up">↑ ' + esc(trafficValue(x.up)) + '</span></span>';
      var track = '<span class="fl-rank-track fl-device-track"><i style="width:' + pct.toFixed(2) + '%;--fl-rank-down-share:' + percentage(x.down, x.value).toFixed(2) + '%"></i></span>';
      body.push('<div class="fl-rank-row ' + (device ? 'fl-device-rank' : 'fl-app-rank') + '"' + selectable + '><span class="fl-rank-index">' + (i + 1) + '</span>' + icon +
        '<div class="fl-rank-name"><b title="' + esc(name) + '">' + esc(name) + '</b><small title="' + esc(subtitle) + '">' + esc(subtitle) +
        '</small>' + track + '</div><strong><span class="fl-rank-total">' + esc(trafficValue(x.value)) + '</span>' + direction + '</strong></div>');
    }
    var symbol = device ? '<circle cx="10" cy="8" r="4"/><path d="M2 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M17 4a4 4 0 0 1 0 8m2 2a6 6 0 0 1 3 6"/>' :
      '<path d="M4 5v15h17M9 15v-4m5 4V4m5 11V8"/>';
    return card('<span class="fl-rank-title"><svg viewBox="0 0 24 24" aria-hidden="true">' + symbol + '</svg>' +
      title + '</span><small>Top 5 · ' + (!this.canWrite || this.failed ? '按总流量' :
        device ? '点击设备查看详情' : '点击应用查看明细') + '</small>', '<div class="fl-rank-list">' + body.join('') + '</div>', 'fl-rank-card');
  };
  // Polls revoke stale results without replacing the dialog or losing focus.
  function pageControls(page, prefix) {
    if (!page || !page.epoch) return '';
    var previous = page.cursors && page.cursors.length;
    var warning = page.warning || (page.gap ? '有记录被覆盖，浏览中断。请刷新后重试。' : '');
    var status = '当前保留 ' + num(page.total) + ' / ' + num(page.capacity) + ' 条 · 已覆盖 ' + num(page.evicted) + ' 条';
    return '<div class="fl-pages"><span role="status" data-fl-page-status>' +
      (page.notice ? esc(page.notice) + ' ' : '') + status + '</span>' +
      '<div class="fl-actions"><button type="button" class="fl-button" data-fl-action="' + prefix +
      '-prev"' + (previous && !warning ? '' : ' disabled') + '>上一页</button>' +
      '<button type="button" class="fl-button" data-fl-action="' + prefix + '-next"' +
      (page.next && !warning ? '' : ' disabled') + '>' + (!page.rows.length && page.next ? '继续查找' : '下一页') +
      '</button></div></div>' + (warning ? '<p class="fl-capacity-warning" role="status">' + esc(warning) + '</p>' : '');
  }
  App.prototype.accessPanel = function () {
    var c = this.state.detailContext;
    if (!c) return '';
    var labels = { loading: '正在读取明细…', error: '读取失败，请稍后重试。', off: '明细采集未开启。',
      expired: '明细已到期，缓存已清除。', changed: '设备运行周期或观察接口已变化，旧明细已撤销。',
      unlinked: '无法把当前设备安全关联到本次运行的地址。', count: '当前为仅计数模式，无法读取逐条明细。' };
    if (c.phase !== 'ready') {
      var hint = labels[c.phase] || '暂无可用明细。';
      var action = c.phase === 'off' || c.phase === 'expired' ? this.link('capture', '前往采集设置') :
        c.phase === 'loading' || c.phase === 'changed' || c.phase === 'count' ? '' :
          '<button type="button" class="fl-button" data-fl-action="access-refresh">重新读取</button>';
      return '<div class="fl-access-state ' + esc(c.phase) + '" role="status"><span>' + esc(hint) +
        '</span>' + action + '</div>';
    }
    var rows = this.accessRows();
    var warning = c.partial ? '<p class="fl-help fl-access-warning">部分地址存在归属冲突，已排除，以下结果可能不完整。</p>' : '';
    var sample = c.page ? '<p class="fl-help">' + (c.period ?
      '按最近活动时间筛选连接。小时统计按流量发生时间计量。搜索和导出仅作用于连接明细。' :
      '按全网保留的连接筛选。导出包含所有匹配页。') + '</p>' :
      '<p class="fl-help">仅从全网最近 256 条明细中筛选，流量可能小于累计值。' +
      (c.evicted ? '已覆盖 ' + num(c.evicted) + ' 条。' : '') + '</p>';
    return warning + this.historyPanel(c) + (c.history ? '<div class="fl-history-toolbar"><b>连接明细</b><small>全网保留 ' +
      esc(spanLabel(c.history.detail_from, c.history.detail_until)) + '</small></div>' : '') +
      '<div class="fl-access-toolbar"><input type="search" data-fl-access-search value="' + esc(c.query || '') + '" placeholder="域名、IP、协议或端口" aria-label="搜索明细">' +
      '<button type="button" class="fl-button" data-fl-action="access-refresh">刷新</button>' +
      '<button type="button" class="fl-button" data-fl-action="access-csv">导出 CSV</button>' +
      '<button type="button" class="fl-button" data-fl-action="access-ndjson">导出 NDJSON</button></div>' + sample +
      '<div data-fl-access-rows>' + rows + '</div>';
  };
  function recordEvidence(row, protocol) {
    var gap = M.gapLabel(row);
    if (protocol && gap === protocol) return '协议头匹配';
    return evidence(row.evidence) + (gap ? ' · ' + gap : '');
  }
  App.prototype.recordTable = function (rows, message) {
    rows = Array.isArray(rows) ? rows : [];
    if (!rows.length) return '<div class="fl-empty">' + esc(message || '当前筛选没有记录。') + '</div>';
    var interfaces = this.state.deviceInfo.interfaces || {};
    var body = rows.map(function (x) {
      var target = recordTarget(x), sub = x.host && x.dst && x.host !== x.dst ? x.dst : '';
      var protocol = M.protocolLabel(x);
      // Optional breaks between DNS labels keep the copied hostname intact.
      var display = esc(target);
      if (x.host && display.length > 20) display = display.replace(/\./g, '.<wbr>');
      return '<tr><td><strong>' + display + '</strong>' +
        (sub ? '<small>' + esc(sub) + '</small>' : '') + '<small>' +
        esc(M.known(x) ? x.name || '#' + x.id : '未识别') + '</small></td><td>' + esc(String(x.proto || '').toUpperCase()) +
        ' / ' + esc(x.port == null ? '—' : x.port) + '<small>源端口 ' + esc(x.sport == null ? '—' : x.sport) + '</small>' +
        (protocol ? '<small>' + esc(protocol) + '</small>' : '') + '</td>' +
        '<td>' + esc(x.client || '—') + (x.ifindex ? '<small>' +
        esc(x.observer || interfaces[x.ifindex] || '#' + x.ifindex) + '</small>' : '') + '</td>' +
        '<td>' + esc(trafficValue(x.up_bytes)) + ' ↑<br>' + esc(trafficValue(x.down_bytes)) + ' ↓</td><td>' +
        esc(recordTime(x.last)) + '</td><td>' + pill(reason(x.reason), Number(x.id) > 0 ? 'ok' : 'attention') +
        '<small>' + esc(recordEvidence(x, protocol)) + '</small></td><td>' + num(x.flows) + '</td></tr>';
    }).join('');
    return '<div class="fl-record-view"><div class="fl-record-hint">↔ 左右滑动查看客户端、流量和识别证据</div>' +
      '<div class="fl-table-wrap fl-access-table" tabindex="0" role="region" aria-label="访问明细表"><table><thead><tr><th>域名 / 目标 IP</th><th>协议 / 目标端口</th><th>客户端</th><th>上下行</th><th>最近访问</th><th>原因 / 证据</th><th>流</th></tr></thead><tbody>' + body + '</tbody></table></div></div>';
  };
  App.prototype.accessRows = function () {
    var c = this.state.detailContext;
    if (!c || c.phase !== 'ready') return '<div class="fl-empty">暂无可用明细。</div>';
    var rows = M.matchRecords ? M.matchRecords(c.rows || [], 'all', c.query || '') : (c.rows || []);
    var missing = c.page && c.page.next ? '本段没有匹配记录，可继续查找。' :
      !c.available ? '还没有采集到明细。' : !c.rows.length ?
      '最近保留的记录中没有此项的明细。' : '当前筛选没有记录。';
    var count = c.page ? '本页 ' + num(rows.length) : num(rows.length) + ' / ' + num(c.rows.length);
    return pageControls(c.page, 'access') + '<div class="fl-access-count" role="status">' + count +
      ' 条记录' + (c.message ? ' · ' + esc(c.message) : '') + '</div>' +
      (c.page && (c.page.warning || c.page.gap) ? '' : this.recordTable(rows, missing));
  };
  App.prototype.paintAccessRows = function () {
    var panel = this.root.querySelector && this.root.querySelector('[data-fl-access-rows]');
    if (!panel) return;
    this.state.detailContext.message = '';
    panel.innerHTML = this.accessRows();
  };
  App.prototype.paintAccess = function () {
    var panel = this.root.querySelector && this.root.querySelector('[data-fl-access-panel]');
    if (!panel) return;
    var active = scope.document && scope.document.activeElement;
    var restore = active && panel.contains && panel.contains(active);
    var input = restore && active.matches('[data-fl-access-search]');
    var range = input && [active.selectionStart, active.selectionEnd, active.selectionDirection];
    var action = restore && active.getAttribute('data-fl-action');
    var saved = ['.fl-history-ranks', '.fl-history-hours', '.fl-history-visit-list', '.fl-access-table'].map(function (selector) {
      var source = panel.querySelector && panel.querySelector(selector);
      if (!source || (selector === '.fl-history-ranks' && /^history-(apps|categories)$/.test(action)) ||
          (selector === '.fl-history-visit-list' && /^history-(more|prev)$/.test(action)) ||
          (selector === '.fl-access-table' && (input || /^access-(next|prev)$/.test(action)))) return null;
      return [selector, source.scrollTop, source.scrollLeft];
    });
    panel.innerHTML = this.accessPanel();
    saved.forEach(function (item) {
      var target = item && panel.querySelector(item[0]);
      if (target) { target.scrollTop = item[1]; target.scrollLeft = item[2]; }
    });
    var target = input ? panel.querySelector('[data-fl-access-search]') :
      action && panel.querySelector('[data-fl-action="' + action + '"]');
    if (target && target.disabled && /^access-(next|prev)$/.test(action))
      target = panel.querySelector('.fl-pages button:not(:disabled)');
    if (target && target.disabled && /^history-(more|prev)$/.test(action))
      target = panel.querySelector('.fl-history-pages button:not(:disabled)');
    if (target && !target.disabled) {
      target.focus({ preventScroll: true });
      if (input) target.setSelectionRange(range[0], range[1], range[2]);
    }
  };
  App.prototype.accessDialog = function () {
    var c = this.state.detailContext;
    if (!c) return '';
    if (c.type === 'device') return this.deviceDetail(c.item);
    var service = c.type === 'service', title = c.item.name;
    var subtitle = (service ? c.item.category + ' · #' + c.id : '流量分类') + ' · 累计 ' + trafficValue(c.item.value);
    var icon = service ? appIcon(c.item, this.opts.iconOptions) :
      '<span class="fl-category-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M10 3a9 9 0 1 0 11 11H10zM14 3v7h7a9 9 0 0 0-7-7z"/></svg></span>';
    return '<dialog class="fl-device-dialog fl-access-dialog" data-fl-access-dialog aria-label="' + (service ? '应用详情' : '分类详情') + '"><section class="fl-device-detail"><div class="fl-device-detail-head">' +
      icon + '<div><strong title="' + esc(title) + '">' + esc(title) + '</strong><span>' + esc(subtitle) + '</span></div>' +
      '<button type="button" class="fl-icon-button" data-fl-access-close aria-label="关闭详情" title="关闭（Esc）" autofocus>×</button></div>' +
      (c.categories ? '<p class="fl-help">包含 ' + esc(c.categories.join('、')) + '</p>' : '') +
      '<div data-fl-access-panel>' + this.accessPanel() + '</div></section></dialog>';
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
      ['接入接口', x.iface], ['观察接口', x.observer], ['频段', withUnit(x.band, 'GHz')], ['RSSI', withUnit(x.rssi_dbm, 'dBm')],
      [x.link_kind === 'wireless' ? '下行协商速率' : '协商速率', withUnit(x.link_rate_mbps, 'Mbps')],
      ['上行协商速率', withUnit(x.rx_mbps, 'Mbps')],
      ['MAC 登记厂商', x.private_mac ? '私有地址，未查询' : x.registrant],
      ['IP 地址', ips.join(' / ')]
    ];
    var stats = [
      ['累计上行', x.up], ['累计下行', x.down], ['总流量', total], ['连接数', x.flows]
    ];
    var parts = x.addressRows || [];
    var addresses = parts.map(function (row) {
      return '<div class="fl-address-row"><div><b>' + esc(row.ip || '地址未知') + '</b><small>' +
        esc([row.kind, row.observer, row.client].filter(Boolean).join(' · ')) + '</small></div><div><b>' +
        esc(trafficValue(row.total)) + '</b><small>' + num(row.flows) + ' 条连接</small></div><div>' +
        '<span class="fl-rank-down">↓ ' + esc(trafficValue(row.down)) + '</span><span class="fl-rank-up">↑ ' +
        esc(trafficValue(row.up)) + '</span></div></div>';
    }).join('');
    if (parts.length) fields = fields.filter(function (f) { return f[0] !== '客户端标识' && f[0] !== 'IP 地址'; });
    var fieldHtml = fields.map(function (field) {
      return '<div class="fl-device-field"><span>' + esc(field[0]) + '</span><b title="' + detailValue(field[1]) + '">' + detailValue(field[1]) + '</b></div>';
    }).join('');
    var statHtml = stats.map(function (field) {
      return '<div class="fl-device-stat"><span>' + esc(field[0]) + '</span><b>' + esc(field[0] === '连接数' ? num(field[1]) : trafficValue(field[1])) + '</b></div>';
    }).join('');
    return '<dialog class="fl-device-dialog fl-access-dialog" data-fl-device-dialog data-fl-access-dialog aria-label="设备详情">' +
      '<section class="fl-device-detail"><div class="fl-device-detail-head">' + deviceIcon(x, this.opts.iconOptions) +
      '<div><strong title="' + esc(name) + '">' + esc(name) + '</strong><span title="' + esc(subtitle) + '">' + esc(subtitle) + '</span></div>' +
      '<button type="button" class="fl-icon-button" data-fl-device-close data-fl-access-close aria-label="关闭设备详情" title="关闭（Esc）" autofocus>×</button></div>' +
      '<div class="fl-device-stats">' + statHtml + '</div>' +
      (parts.length ? '<div class="fl-address-list"><b>地址与客户端标识</b>' +
        (parts.length > 1 && x.mac ? '<p class="fl-help">同一 MAC 下的地址分别计量，上方已合并为一台设备。</p>' : '') +
        addresses + '</div>' : '') +
      '<details class="fl-device-more"><summary>设备与接入信息</summary><div class="fl-device-fields">' +
      fieldHtml + '</div></details>' + (this.state.detailContext && this.state.detailContext.period ? '' : '<b>访问明细</b>') +
      '<div data-fl-access-panel>' + this.accessPanel() + '</div></section></dialog>';
  };
  // Physical WAN deltas have their own clock and can include hardware
  // forwarding. Never pass them into the application accounting model.
  App.prototype.wanReference = function (loading, failed) {
    if (typeof this.api.wan_status !== 'function') return '';
    var w = this.wan || {}, pair = w.supported === true && w.available === true && !failed &&
      M.bytePair && M.bytePair(w);
    var day = /^\d{4}-\d{2}-\d{2}$/.test(w.day) ? w.day : '';
    function clock(v) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '—'; }
    var marks = [];
    if (w.running === false) marks.push('采样已停止');
    if (w.partial === true) marks.push('非完整日');
    if (w.gaps > 0) marks.push('中断 ' + num(w.gaps) + ' 次');
    if (w.degraded === true) marks.push('计量降级');
    var status = !w.supported || failed ? (w.failed || failed ? '暂时无法读取' : '当前版本不可用') :
      !pair ? (w.running === false ? '采样未运行' : '等待有效样本') :
      [day, clock(w.day_since_hm) + ' – ' + clock(w.last_hm)].filter(Boolean).join(' · ');
    var title = pair && marks.length ? marks.join(' · ') : '独立参考';
    var ports = pair && Array.isArray(w.ports) ? w.ports.filter(function (port) {
      return port && validIface(port.name);
    }) : [];
    var columns = [['合计', 'total'], ['下载', 'down'], ['上传', 'up']];
    function portRow(name, description, traffic) {
      return '<div><span><b>' + esc(name) + '</b>' + esc(description) + '</span>' +
        columns.map(function (column) {
          return '<span><span class="fl-wan-label">' + column[0] + ' </span><strong>' +
            esc(trafficValue(traffic && traffic[column[1]])) + '</strong></span>';
        }).join('') + '</div>';
    }
    var extra = ports.map(function (port) {
      var source = port.source === 'switch' ? '交换芯片' : port.source === 'netdev' ? '系统接口' : '';
      var detail = [source, port.active === false && '当前未采样'].filter(Boolean).join(' · ');
      return portRow(port.name, detail, M.bytePair(port));
    }).join('');
    var cumulative = pair && M.bytePair(w, 'since_');
    if (cumulative) {
      // since_hm carries no date. Do not imply it is today's start time.
      var start = w.since && w.since === w.day_since ? '今日 ' + clock(w.since_hm) :
        w.since && w.since < w.day_since ? '早于今日' : '';
      extra += portRow('本次采样累计', start, cumulative);
    }
    var detail = '<div class="fl-wan-rows">' + extra + '</div>' +
      '<p>按路由器当地时间统计外网端口，可能包含硬件加速流量。独立参考，不计入应用流量和识别率。' +
      (w.degraded ? '部分数据来自系统接口计数，可能遗漏硬件转发流量。' : '') + '</p>';
    var values = columns.map(function (row) {
      var value = trafficValue(pair ? pair[row[1]] : null);
      var amount = esc(value).replace(/ ([A-Za-z]+)$/, ' <small>$1</small>');
      return '<span class="fl-wan-number ' + row[1] + '">' + row[0] +
        '<b title="' + esc(value) + '">' + (loading ? skeleton() : amount) + '</b></span>';
    }).join('');
    // LuCI themes add decorations to summary elements. Keep the only
    // disclosure indicator outside the grid and let a native button handle keys.
    return '<section data-fl-wan-ports class="fl-card fl-wan">' +
      '<button type="button" class="fl-wan-toggle" data-fl-wan-toggle aria-expanded="' + this.wanOpen + '" ' +
      'aria-controls="flowloom-wan-detail"><span class="fl-wan-time"><span class="fl-wan-heading">' +
      '<b>今日 WAN 流量</b><span class="fl-wan-note' + (pair && marks.length ? ' warn' : '') +
      '" title="' + esc(title) + '">' + (loading ? skeleton() : esc(title)) + '</span></span>' +
      '<span class="fl-wan-period">' + (loading ? skeleton() : esc(status)) + '</span></span>' +
      values + '<span class="fl-wan-chevron" aria-hidden="true"></span></button>' +
      '<div id="flowloom-wan-detail" data-fl-wan-detail' + (this.wanOpen ? '' : ' hidden') + '>' + detail + '</div></section>';
  };
  App.prototype.dashboardStatus = function (s, traffic) {
    var recognized = traffic && traffic.matched && traffic.unknown != null ?
      traffic.accounted.total - traffic.unknown : null;
    var rows = [
      ['观察接口', s.interface || '—'],
      ['资源档位', s.profile || '—'],
      ['工作模式', s.mode === 'count' ? '仅计数' : '应用观察'],
      ['规则库', (s.rules && s.rules.version != null ? 'v' + s.rules.version : '—') + ' · ' + num(s.rules && s.rules.count) + ' 项'],
      ['TCX 可见流量', trafficValue(s.online === true && traffic && traffic.visible ? traffic.visible.total : null)],
      ['已识别流量', trafficValue(recognized)]
    ];
    var uptime = Number.isSafeInteger(s.uptime) && s.uptime >= 0 ? duration(s.uptime) : '—';
    return card('运行状态 <small>本次运行 ' + esc(uptime) + '</small>', '<div class="fl-dashboard-status">' + rows.map(function (x) {
      return '<div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></div>';
    }).join('') + '</div>', 'fl-status-card');
  };
  // The daemon reports a monotonic duration, not an absolute clock value.
  // Label the browser-local estimate and never extrapolate a stale snapshot.
  function runStart(status, live) {
    if (!live || !Number.isSafeInteger(status.uptime) || status.uptime < 0 || status.uptime > 3155760000)
      return '----/--/-- --:--';
    var date = new Date(Date.now() - status.uptime * 1000);
    var pad = function (n) { return ('0' + n).slice(-2); };
    return date.getFullYear() + '/' + pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + ' ' +
      pad(date.getHours()) + ':' + pad(date.getMinutes());
  }
  App.prototype.overview = function (skeleton, failed) {
    var s = this.state.status || {}, st = s.stats || {}, r = s.rules || {};
    var traffic = skeleton ? null : (M.traffic ? M.traffic(s, this.state.catalog, undefined, this.state.deviceInfo) : null);
    var accounted = traffic && traffic.matched ? traffic.accounted : null;
    // Without observer health, old cores may repeat the per-flow tally in
    // the interface fields. Do not label this fallback as measured by TCX.
    var visible = s.online === true && !failed && traffic ? traffic.visible : null;
    var total = accounted ? accounted.total : visible && visible.total;
    var up = accounted ? accounted.up : visible && visible.up;
    var down = accounted ? accounted.down : visible && visible.down;
    var coverage = traffic && traffic.coverage != null ? (traffic.coverage * 100).toFixed(1) + '%' : '—';
    var unknownBytes = traffic && traffic.unknown != null ? trafficValue(traffic.unknown) : '—';
    var live = !skeleton && !failed && s.online === true;
    var mode = skeleton ? '读取中' : failed ? '未连接' : live ? (s.mode === 'count' ? '仅计数' : '运行中') : '离线';
    var placeholder = '<span class="fl-skeleton"></span>';
    var metricTotal = skeleton ? placeholder : trafficValue(total);
    var metricDown = skeleton ? placeholder : trafficValue(down);
    var metricUp = skeleton ? placeholder : trafficValue(up);
    var metricCoverage = skeleton ? placeholder : coverage;
    var unknownAccess = live && this.canWrite && traffic && traffic.unknown > 0 ?
      accessTrigger('unknown', 'coverage', '未识别流量') : '';
    var coverageNote = traffic && traffic.countOnly ? '仅计数 · 不识别' : '未识别 ' + unknownBytes;
    return this.heading('仪表盘', '本次启动约 ' + runStart(s, live) + ' · 识别率按已计量流量计算，硬件加速可能绕过观察点。',
      this.link('capture', '采集设置') + pill(mode, live ? 'ok' : 'warn')) +
      '<div class="fl-grid metrics dashboard-metrics">' +
      metric(!accounted && visible ? 'TCX 可见流量' : '已计量总流量', metricTotal,
        accounted ? 'TCX 可见 ' + trafficValue(visible ? visible.total : null) : '等待逐流计量', 'primary') +
      metric('下载', metricDown, accounted ? '按流计量 · 接收' : 'TCX 可见', 'download') +
      metric('上传', metricUp, accounted ? '按流计量 · 发送' : 'TCX 可见', 'upload') +
      metric('已识别占比', metricCoverage, coverageNote,
        traffic && traffic.coverage != null ? 'good' : 'attention', unknownAccess) + '</div>' +
      this.wanReference(skeleton, failed) +
      '<div class="fl-grid dashboard-grid"><div>' + this.trafficChart(s) + '</div><div>' + this.categoryBars(traffic, skeleton) + '</div></div>' +
      '<div class="fl-grid dashboard-grid lower"><div>' + this.ranking('设备流量排行', traffic && traffic.devices, true) + '</div><div>' +
      this.ranking('应用流量排行', traffic && traffic.apps) + '</div></div>' +
      '<div class="fl-grid dashboard-grid support"><div>' + this.dashboardStatus(s, traffic) + '</div><div>' +
      card('连接概况', '<div class="fl-dashboard-counts"><div><b>' + num(st.flows) + '</b><span>已判定连接</span></div><div><b>' + num(st.known) + '</b><span>已识别</span></div><div><b>' + num(st.unknown) + '</b><span>未识别</span></div><div><b>' + num(st.packets) + '</b><span>可见报文</span></div></div>') + '</div><div>' +
      card('未识别主因', this.reasons(s.reasons || []), 'fl-reasons-card') + '</div></div>';
  };
  // Older cores have flow counts only. A gap is a breakdown of one primary
  // reason, never additional traffic to be added to the dashboard totals.
  function reasonValue(row) {
    var pair = M.bytePair && M.bytePair(row);
    var amount = pair ? '<span class="fl-reason-size" title="上传 ' + trafficValue(pair.up) +
      ' · 下载 ' + trafficValue(pair.down) + '">' + trafficValue(pair.total) + '</span>' : '';
    return '<b>' + amount + num(row.flows) + ' 条</b>';
  }
  // Missing traffic in even one row makes relative byte shares unreliable.
  // Keep sorting exact above 2^53, converting only the final bar width.
  function rankedReasons(items) {
    var rows = (Array.isArray(items) ? items : []).filter(Boolean).map(function (row) {
      return { row: row, pair: M.bytePair && M.bytePair(row) };
    });
    var byBytes = rows.length > 0 && rows.every(function (x) { return x.pair; }) &&
      rows.some(function (x) { return x.pair.total > 0; });
    var total = byBytes && typeof BigInt === 'function' ? BigInt(0) : 0;
    rows.forEach(function (x) {
      x.weight = byBytes ? x.pair.total : asNumber(x.row.flows);
      total += x.weight;
    });
    rows.sort(function (a, b) {
      return a.weight === b.weight ? asNumber(b.row.flows) - asNumber(a.row.flows) : a.weight > b.weight ? -1 : 1;
    });
    return { rows: rows, total: total, byBytes: byBytes };
  }
  function reasonPercentage(value, total) {
    if (typeof value === 'bigint' && typeof total === 'bigint') {
      if (total <= BigInt(0)) return 0;
      return Number(value * BigInt(10000) / total) / 100;
    }
    return percentage(value, total);
  }
  App.prototype.reasons = function (rs) {
    var ranked = rankedReasons(rs);
    if (!ranked.rows.length) return empty('暂无未识别主因');
    return '<ul class="fl-list">' + ranked.rows.map(function (x) {
      return '<li><span>' + esc(reason(x.row.reason)) + '</span>' + reasonValue(x.row) + '</li>';
    }).join('') + '</ul>';
  };
  // Keep card dimensions stable while waiting for a snapshot or when the
  // daemon is offline. Omit absent data for callers outside the rules page.
  App.prototype.gaps = function (items, reserve) {
    var main = this.state.status.reasons;
    var primary = reserve && (this.reasonGroup === 'primary' ||
      (!this.reasonGroup && Array.isArray(main) && main.length));
    var ranked = rankedReasons(primary ? main : items), rows = ranked.rows;
    if (!reserve && !rows.length) return '';
    var controls = '<div class="fl-reason-controls" role="group" aria-label="未识别原因层级">' +
      [['primary', '主因'], ['detail', '细分']].map(function (item) {
        return '<button type="button" data-fl-reason-group="' + item[0] + '" aria-pressed="' +
          (item[0] === (primary ? 'primary' : 'detail')) + '">' + item[1] + '</button>';
      }).join('') + '</div>';
    var content;
    if (this.state.loading) {
      content = '<div class="fl-gap-placeholder">' + skeleton('82%') + skeleton('72%') +
        skeleton('65%') + skeleton('46%') + '</div>';
    } else if (!rows.length) {
      content = empty(this.failed ? '暂时无法读取统计' : this.state.status.mode === 'count' ?
        '仅计数模式不分析应用' : primary ? '暂无未识别主因' : '暂无可细分的未识别连接');
    } else {
      content = rows.map(function (x) {
        var label = esc(reason(x.row.reason));
        return '<div class="fl-gap-row"><span title="' + label + '">' + label + '</span>' + reasonValue(x.row) +
          '<i aria-hidden="true"><i style="width:' + reasonPercentage(x.weight, ranked.total).toFixed(2) + '%"></i></i></div>';
      }).join('');
    }
    return card('未识别原因' + controls,
      '<div data-fl-gaps tabindex="0" aria-label="' + (primary ? '未识别主因' : '未识别细分') + '">' + content + '</div>' +
      '<p>按' + (ranked.byBytes ? '流量' : '连接数') + '降序。细分已计入“缺少证据”和“无端点规则”，无需相加。</p>',
      'fl-rule-diagnostic fl-reason-panel');
  };
  App.prototype.protocols = function (items, reserve) {
    var rows = (Array.isArray(items) ? items : []).filter(function (x) { return x && x.id; });
    if (!reserve && !rows.length) return '';
    var ranked = rankedReasons(this.state.status.mode === 'count' ? [] : rows);
    var content;
    if (this.state.loading) {
      content = '<div class="fl-gap-placeholder">' + skeleton('82%') + skeleton('72%') +
        skeleton('65%') + skeleton('46%') + '</div>';
    } else if (!ranked.rows.length) {
      content = empty(this.failed ? '暂时无法读取协议统计' : this.state.status.mode === 'count' ?
        '仅计数模式不分析协议' : Array.isArray(items) ? '暂无协议线索' : '当前核心未提供协议统计');
    } else {
      content = ranked.rows.map(function (x) {
        var row = x.row, label = esc(row.label || row.id);
        var confidence = row.confidence === 'header' ? '报文头' :
          row.confidence === 'address_port' ? '地址和端口' : row.confidence === 'port_hint' ? '端口提示' : '来源未知';
        return '<div class="fl-gap-row"><span title="' + label + ' · ' + confidence + '">' + label +
          '<small class="fl-protocol-confidence">' + esc(confidence) + '</small></span>' +
          reasonValue(row) + '<i aria-hidden="true"><i style="width:' +
          reasonPercentage(x.weight, ranked.total).toFixed(2) + '%"></i></i></div>';
      }).join('');
    }
    return card('协议线索 <small>独立于应用识别</small>',
      '<div data-fl-protocols tabindex="0" aria-label="协议线索统计">' + content + '</div>' +
      '<p>协议流量可能与应用统计重叠，不单独计入应用识别率。仅凭端口无法确定应用。</p>',
      'fl-rule-diagnostic fl-protocol-panel');
  };
  App.prototype.filterRules = function (services) {
    var self = this, query = String(this.ruleSearch || '').trim().toLowerCase();
    return services.filter(function (x) {
      var category = String(x.category || '其他');
      if (self.ruleCategory !== 'all' && category !== self.ruleCategory) return false;
      return !query || [x.name, category, '#' + x.id, x.learnable ? '可学习' : '固定'].join(' ')
        .toLowerCase().includes(query);
    }).sort(function (a, b) {
      return compareRuleText(a.category, b.category) || compareRuleText(a.name, b.name) ||
        Number(a.id || 0) - Number(b.id || 0);
    });
  };
  App.prototype.rulePager = function (total) {
    if (this.state.loading) return '';
    var pages = Math.ceil(total / rulePageSize);
    this.rulePage = Math.max(0, Math.min(this.rulePage, pages - 1));
    if (pages <= 1) return '';
    var options = '';
    for (var i = 0; i < pages; i++) {
      options += '<option value="' + i + '"' + (i === this.rulePage ? ' selected' : '') +
        '>第 ' + (i + 1) + ' / ' + pages + ' 页</option>';
    }
    return '<button type="button" class="fl-button" data-fl-action="rule-prev"' +
      (this.rulePage ? '' : ' disabled') + '>上一页</button>' +
      '<select data-fl-rule-page aria-label="跳至服务目录页">' + options + '</select>' +
      '<button type="button" class="fl-button" data-fl-action="rule-next"' +
      (this.rulePage + 1 === pages ? ' disabled' : '') + '>下一页</button>';
  };
  App.prototype.ruleCatalogRows = function (rows) {
    var self = this;
    if (this.state.loading) return '<div class="fl-rule-list" aria-hidden="true">' +
      ('<div class="fl-rule-row">' + skeleton('100%') + skeleton('75%') + '</div>').repeat(20) + '</div>';
    if (!rows.length) return empty(this.failed ? '暂时无法读取目录' :
      this.ruleSearch || this.ruleCategory !== 'all' ? '没有符合条件的服务' : '暂无服务条目');
    var start = this.rulePage * rulePageSize;
    return '<div class="fl-rule-list">' + rows.slice(start, start + rulePageSize).map(function (x) {
      var title = esc(x.name || ('服务 #' + x.id));
      return '<div class="fl-rule-row"><span class="fl-rule-icon">' + appIcon(x, self.opts.iconOptions) +
        '</span><span class="fl-rule-name"><b title="' + title + '">' + title + '</b>' +
        '<small>' + esc(x.category || '其他') + ' · #' + esc(x.id) + '</small></span>' +
        (x.learnable ? pill('可学习', 'ok') : '') + '</div>';
    }).join('') + '</div>';
  };
  App.prototype.renderRuleCatalogBody = function (focus) {
    var target = this.root.querySelector && this.root.querySelector('[data-fl-rule-catalog]');
    if (!target) return;
    var services = this.state.catalog.services || [], rows = this.filterRules(services);
    var pager = this.root.querySelector('[data-fl-rule-pager]'), controls = this.rulePager(rows.length);
    if (pager) pager.innerHTML = controls;
    target.innerHTML = this.ruleCatalogRows(rows);
    target.scrollTop = 0;
    var count = this.root.querySelector('[data-fl-rule-count]');
    if (count) count.textContent = num(rows.length) + ' / ' + num(services.length) + ' 项';
    if (focus) {
      var next = this.root.querySelector(focus);
      if (!next || next.disabled) next = this.root.querySelector('[data-fl-rule-page]') || target;
      if (next.focus) next.focus({ preventScroll: true });
    }
  };
  App.prototype.capacity = function (s, reserve) {
    if (!reserve && (!s.stats || !s.health)) return '';
    var st = s.stats || {}, h = s.health || {}, loading = this.state.loading;
    var items = [
      ['采样限额', h.limited], ['内核流表已满', h.table_full],
      ['核心拒收', st.rejected], ['其他观察损失', M.observationLoss(st, h)],
      ['核心流表淘汰', st.evicted], ['采样池已满', st.sample_full]
    ];
    return card('观察容量 <small>观察损失 ' + num(st.dropped) + ' 次</small>',
      '<div class="fl-capacity">' + items.map(function (item) {
        return '<div><span>' + item[0] + '</span><strong>' + (loading ? skeleton() : num(item[1])) + '</strong></div>';
      }).join('') + '</div><p>前四项合计为观察损失，无法据此判断转发丢包。硬件加速可能绕过 TCX 观察点，这部分流量不计入应用或未识别流量。</p>',
      'fl-rule-diagnostic');
  };
  App.prototype.filterDeviceList = function () {
    var list = this.root.querySelector('[data-fl-devices]');
    if (!list) return;
    var filter = this.deviceFilter, terms = this.deviceSearch.toLowerCase().trim().split(/\s+/).filter(Boolean);
    var count = 0;
    list.querySelectorAll('[data-fl-link-filter]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-fl-link-filter') === filter));
    });
    list.querySelectorAll('.fl-device-table-row').forEach(function (row) {
      var searchable = row.getAttribute('data-fl-keywords');
      row.hidden = (filter !== 'all' && row.getAttribute('data-fl-kind') !== filter) ||
        !terms.every(function (term) { return searchable.includes(term); });
      if (!row.hidden) ++count;
    });
    list.querySelector('[data-fl-no-device]').hidden = count !== 0;
  };
  App.prototype.deviceList = function (devices) {
    var counts = { all: devices.length, wired: 0, wireless: 0, unknown: 0 };
    var iconOptions = this.opts.iconOptions, clickable = this.canWrite && !this.failed;
    var body = devices.map(function (device) {
      var x = deviceMeta(device), name = deviceTitle(x);
      var kind = ['wired', 'wireless'].includes(x.link_kind) ? x.link_kind : 'unknown';
      counts[kind]++;
      var connection = linkLabel(x) || '接入未知';
      var info = [x.ip && x.ip !== name && x.ip, x.observer, x.brand, x.type].filter(Boolean).join(' · ');
      var signal = [x.rssi_dbm != null && x.rssi_dbm + ' dBm', x.link_rate_mbps != null &&
        x.link_rate_mbps + ' Mbps'].filter(Boolean).join(' · ');
      var words = [name, x.hostname, x.alias, x.brand, x.type, x.mac, x.registrant, x.iface, x.observer, connection, x.client,
        x.private_mac && '私有地址'].concat(x.ips, x.clients).filter(Boolean).join(' ').toLowerCase();
      var linkIcon = kind === 'wireless' ? '<path d="M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6 6 0 0 1 8 0M12 20h.1"/>' :
        kind === 'wired' ? '<path d="M5 3h14v9l-4 4H9l-4-4ZM9 4v4m3-4v4m3-4v4m-3 8v5"/>' : '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3l-1 2m0 3h.1"/>';
      var trigger = clickable ? ' data-fl-device="' + esc(deviceKey(x)) + '"' +
        accessTrigger('device', deviceKey(x), '设备 ' + name + ' ') : '';
      return '<div class="fl-device-table-row"' + trigger +
        ' data-fl-kind="' + kind + '" data-fl-keywords="' + esc(words) + '">' +
        '<span class="fl-device-heading">' + deviceIcon(x, iconOptions) + '<span><b title="' + esc(name) + '">' + esc(name) + '</b>' +
        '<small>' + esc(info || x.mac || '暂无设备信息') + (x.private_mac ? ' <span class="fl-private-address">私有地址</span>' : '') + '</small></span></span>' +
        '<span class="fl-device-access"><svg viewBox="0 0 24 24" aria-hidden="true">' + linkIcon + '</svg><span>' +
        esc(connection) + '<small>' + esc(signal || x.iface || '—') + '</small></span></span>' +
        '<span class="fl-device-volume"><b>' + esc(trafficValue(x.total)) + '</b><small>' + num(x.flows) + ' 条连接</small></span>' +
        '<span class="fl-device-pair"><span>↓ ' + esc(trafficValue(x.down)) + '</span><span>↑ ' + esc(trafficValue(x.up)) +
        '</span></span>' + (clickable ? '<span class="fl-device-arrow" aria-hidden="true">›</span>' : '') + '</div>';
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
      var trigger = self.canWrite && !self.failed ? accessTrigger('service', x.id, '应用 ' + x.name + ' ') : '';
      return '<tr' + trigger + '><td><div class="fl-table-primary">' + appIcon(x, self.opts.iconOptions) +
        '<span><strong>' + esc(x.name) + '</strong><small>' + esc(x.category) + ' · #' + esc(x.id) +
        '</small></span></div></td><td>' + num(x.flows) + '</td><td>' + bytes(x.up) + '</td><td>' + bytes(x.down) + '</td></tr>';
    }).join('') || '<tr><td colspan="4">' + empty('暂无服务结果') + '</td></tr>';
    return this.heading('服务与设备', '按本次运行累计流量排序。接入信息来自最近一次本地查询，连接数为累计值。') +
      this.deviceList(traffic.devices) + card('服务结果', '<div class="fl-table-wrap"><table><thead><tr><th>服务</th>' +
      '<th>流</th><th>上行</th><th>下行</th></tr></thead><tbody>' + rows + '</tbody></table></div>');
  };
  function hourlyPanel(summary) {
    if (!summary) return '';
    var totals = summary.totals, series = summary.series;
    function counter(label, i) {
      return '<div class="fl-hour-total"><span>' + label + '</span><b>' + num(totals[i]) +
        ' 条</b><small>↑ ' + bytes(totals[2 + 2 * i]) + '　↓ ' + bytes(totals[3 + 2 * i]) + '</small></div>';
    }
    var peak = 0, bars = '', span = 24;
    if (series.length) {
      var newest = series[0].time, oldest = series[series.length - 1].time;
      span = Math.max(span, 1 + (newest - oldest) / 3600);
      series.forEach(function (x) { peak = Math.max(peak, Number(x.known + x.unknown)); });
      bars = series.map(function (x) {
        var title = recordTime(x.time) + ' · 已识别 ' + bytes(x.known) + ' · 未识别 ' + bytes(x.unknown);
        return '<i title="' + esc(title) + '" style="grid-column:' + (span - (newest - x.time) / 3600) +
          '"><i style="height:' + percentage(x.unknown, peak).toFixed(3) +
          '%"></i><i style="height:' + percentage(x.known, peak).toFixed(3) + '%"></i></i>';
      }).join('');
    }
    var title = '全网小时统计 <small>本次采集 · 最多 7 天</small>';
    var plot = '<div class="fl-hour-plot" aria-hidden="true" style="--fl-hours:' + span + '">' + bars + '</div>';
    return card(title, '<div class="fl-hour-summary">' + counter('已识别', 0) + counter('未识别', 1) +
      '<div>' + plot + '<small>' + (series.length ? '每小时上下行合计 · 不随筛选改变' :
        '正在等待本次采集的连接') + '</small></div></div>', 'fl-hour-card');
  }
  App.prototype.unknown = function () {
    var rec = this.state.records || {}, rows = rec.rows || [], filtered = M.matchRecords ? M.matchRecords(rows, this.recordMode, this.recordSearch) : rows;
    var endpoints = M.endpoints(filtered);
    var repeats = M.repeatedUnknown(filtered);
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
          var x = g.row, protocol = M.protocolLabel(x);
          return '<span class="fl-service-chip"><b>' + esc(x.host || x.dst) + ' · ' +
            num(g.count) + ' 条</b><small>' + esc(x.client + ' → ' + x.dst + ' · ' +
            String(x.proto).toUpperCase() + '/' + x.port) + '</small><small>' +
            esc(reason(x.reason)) + ' · ' + esc(recordEvidence(x, protocol)) + '</small>' +
            (protocol ? '<small>' + esc(protocol) + '</small>' : '') + '</span>';
        }).join('') + '</div>';
    }
    var disabled = this.canExport() ? '' : ' disabled';
    var missing = rec.next ? '本段没有匹配记录，可继续查找。' : rec.epoch && rec.total ? '当前筛选没有记录。' :
      this.recordError ? '读取失败，请检查权限并刷新。' : !this.expires ?
      '当前筛选没有记录。明细未开启或已到期。' : !rows.length ? '还没有采集到明细。' : '当前筛选没有记录。';
    return this.heading('其他 / 未识别', '可按域名、目标 IP、端口、协议、客户端和原因检索。细分原因支持中文或代码。',
      this.link('capture', '采集设置') + '<button class="fl-button primary" data-fl-action="export"' + disabled + '>导出当前 CSV</button>' +
      '<button class="fl-button" data-fl-action="export-ndjson"' + disabled + '>导出 NDJSON</button>') +
      '<div data-fl-hours>' + hourlyPanel(rec.hours) + '</div>' +
      card('记录筛选 <small data-fl-filter-count>' + (rec.epoch ? '本页 ' + num(filtered.length) + ' 条 · 导出全部匹配页' :
        num(filtered.length) + ' / ' + num(rows.length) + ' 行 · 被覆盖 ' + num(rec.evicted) + ' 行') + '</small>',
        '<div class="fl-form-grid fl-record-filter"><label>范围<select data-fl-record-mode><option value="all" ' +
        (this.recordMode === 'all' ? 'selected' : '') + '>全部</option><option value="unknown" ' +
        (this.recordMode === 'unknown' ? 'selected' : '') + '>未识别</option><option value="known" ' +
        (this.recordMode === 'known' ? 'selected' : '') + '>已识别</option></select></label><label>关键词<input data-fl-record-search value="' +
        esc(this.recordSearch) + '" placeholder="域名、IP、端口、原因、客户端"></label></div>' +
        '<div data-fl-pagination>' + pageControls(rec, 'page') + '</div><div data-fl-endpoints>' + summary +
        '</div><div id="fl-records-table">' + (rec.warning || rec.gap ? '' : this.recordTable(filtered, missing)) + '</div>');
  };
  App.prototype.renderRecordsBody = function () {
    var self = this, view = document.createElement('div');
    var active = scope.document && scope.document.activeElement;
    var action = active && this.root.contains && this.root.contains(active) && active.getAttribute('data-fl-action');
    view.innerHTML = this.unknown();
    var disabled = !this.canExport();
    this.root.querySelectorAll('[data-fl-action="export"], [data-fl-action="export-ndjson"]').forEach(function (button) {
      button.disabled = disabled;
    });
    ['[data-fl-hours]', '[data-fl-filter-count]', '[data-fl-pagination]', '[data-fl-endpoints]', '#fl-records-table'].forEach(function (selector) {
      var current = self.root.querySelector(selector), next = view.querySelector(selector);
      if (!current || !next) return;
      // Retain the scrolling region (and native keyboard focus) while
      // replacing every row. An empty or revoked result removes the region.
      if (selector === '#fl-records-table' && current.querySelector) {
        var body = current.querySelector('tbody'), replacement = next.querySelector('tbody');
        if (body && replacement) { body.replaceWith(replacement); return; }
      }
      current.replaceWith(next);
    });
    if (/^page-(next|prev)$/.test(action)) {
      var button = this.root.querySelector('[data-fl-action="' + action + '"]:not(:disabled)') ||
        this.root.querySelector('[data-fl-pagination] button:not(:disabled)');
      if (button) button.focus({ preventScroll: true });
    }
  };
  function gameRoutes(catalog, selections) {
    var list = Array.isArray(catalog && catalog.services) ? catalog.services : [];
    var available = new Map(list.filter(function (s) { return s && s.learnable === true; })
      .map(function (s) { return [s.id, s]; }));
    // Stable parent IDs in transfer-ID order, checked against the catalogue.
    // The shared Tencent downloader is intentionally independent of WeGame.
    var parents = [1039, 3342, 1040, 1041, 3001, 3002, 1098, 1099, 1100, 1106, 3017,
      3018, 3021, 3824, 1102, 1108, 1285, 1266, 1278, 1169, 1280, 1291, 1298, 1300, 3839, 0];
    var count = 0;
    function picker(service) {
      if (!service) return '—';
      var key = 'game-' + service.id;
      if (selections[key]) count++;
      return '<label><small>' + esc(service.name) + ' · #' + service.id + '</small><select data-fl-p="' + key + '">' +
        '<option value="" selected>不指定</option><option value="wan1">WAN 1</option><option value="wan2">WAN 2</option>' +
        '<option value="dual">按权重分配</option><option value="backup">主备切换</option></select></label>';
    }
    var rows = parents.map(function (id, index) {
      var ordinary = available.get(id), download = available.get(5001 + index);
      if (!download || download.category !== '游戏下载' || (id && (!ordinary || ordinary.category !== '游戏'))) return '';
      return '<tr><td>' + picker(ordinary) + '</td><td>' + picker(download) + '</td></tr>';
    }).join('');
    if (!rows) return '';
    return '<details class="fl-builder-group fl-game-routes"' + (count ? ' open' : '') + '>' +
      '<summary>游戏分流 · 普通连接与下载更新' + (count ? '（已指定 ' + count + ' 项）' : '') + '</summary>' +
      '<p class="fl-help">两列可以单独选线，不指定时继续匹配其他规则。腾讯公共游戏下载单列。' +
      '需要开启地址学习，仅影响同一客户端后续访问同一目标地址、协议和端口的新连接。' +
      '没有可见主机名的对局流量可能无法识别。检测到共享地址冲突时会撤销学习结果。</p>' +
      '<div class="fl-table-wrap"><table><thead><tr><th>普通连接</th><th>下载与更新</th></tr></thead><tbody>' +
      rows + '</tbody></table></div></details>';
  }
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
      gameRoutes(this.state.catalog, this.builderValues) +
      '<button class="fl-button primary" data-fl-action="policy-build">生成策略文本</button></div>';
    var preview = this.preview ? '<div data-fl-preview>' + card('策略预览', '<pre class="fl-preview">' + esc(this.preview) + '</pre>') + '</div>' : '';
    return warning + this.heading('线路与分流', '新连接按策略选线，已有连接保留原有连接跟踪标记。' + takeover, '<button class="fl-button" data-fl-action="route-plan">预览</button><button class="fl-button primary" data-fl-action="route-apply">应用</button><button class="fl-button danger" data-fl-action="route-stop">停止接管</button>') + card('线路状态', '<div class="fl-table-wrap"><table><thead><tr><th>线路</th><th>健康</th><th>选路次数</th><th>发送</th><th>接收</th></tr></thead><tbody>' + rows + '</tbody></table></div>') + preview + card('基础配置器', builder) + card('高级策略文本', '<p class="fl-help">先生成或手工编辑，预览成功后再应用。示例使用文档保留网段，请换成实际地址和接口。基础配置未设置主动探测，主备切换需另行添加 probe 行。</p><textarea class="fl-code" data-fl-route-config spellcheck="false">' + esc(cfg) + '</textarea>');
  };
  App.prototype.ruleUploadPanel = function () {
    if (!this.canWrite || !this.ruleInfo || this.ruleInfo.upload_supported !== true ||
        typeof this.api.rule_upload !== 'function' || this.failed) return '';
    var up = this.ruleUpload, ready = up.phase === 'ready' && M.rulePreview(this.ruleInfo, up) && up.until > Date.now();
    var status = {
      idle: this.opts.demo ? '离线演示只在浏览器中读取文件，无法验签或安装。' :
        '选择已签名的 flowloom.flb，上传后先预检。文件只发给本机路由器。',
      reading: '正在读取文件…',
      selected: '已读取规则包，尚未上传或验证签名。',
      uploading: this.opts.demo ? '正在模拟分块上传…' : '正在上传到本机路由器…',
      prechecking: '正在验证签名、规则格式和服务目录…',
      ready: ready ? '签名有效，服务目录兼容，可以安装。请在预检后 5 分钟内确认。' : '预检已失效，请重新上传。',
      installing: '正在安装，请等待路由器确认。',
      error: up.message
    };
    function button(name, label, disabled, primary) {
      return '<button type="button" class="fl-button' + (primary ? ' primary' : '') +
        '" data-fl-action="rule-' + name + '"' + (disabled ? ' disabled' : '') + '>' + label + '</button>';
    }
    var controls = '', summary = '', enabled = this.canUploadRules();
    if (['idle', 'error'].includes(up.phase)) {
      controls = '<input type="file" hidden accept=".flb" data-fl-rule-upload aria-label="选择签名规则包">' +
        button('pick', '选择规则包', !enabled);
    } else if (up.phase !== 'installing') {
      controls = button('cancel', '取消');
      if (up.phase === 'selected') controls += button('upload', '上传并预检', !enabled, true);
      if (ready) controls += button('install', '确认安装', !enabled, true);
    }
    if (up.name) summary += '<div><bdi>' + esc(up.name) + '</bdi> · ' + num(up.size) + ' 字节</div>';
    if (up.phase === 'uploading')
      summary += '<progress data-fl-upload-progress aria-label="规则包上传进度" max="' + up.size + '" value="' + up.offset + '"></progress>';
    if (up.hash) summary += '<div>整包 SHA-256 <code>' + esc(up.hash) + '</code></div>';
    if (ready) {
      var p = up.meta;
      summary += '<div class="fl-upload-result">FLR1 · v' + p.version + ' · ' + num(p.services) + ' 项服务 · ' +
        num(p.count) + ' 条规则 · ' + num(p.bytes) + ' 字节</div>' +
        '<div>规则库 SHA-256 <code>' + esc(p.sha256) + '</code></div>' +
        '<div>安装会短暂重载规则，失败时会尝试恢复原规则。本次操作不连接外网，不修改网络、DNS、策略路由或硬件卸载设置。</div>';
    }
    return '<div class="fl-upload-panel"><div><b>手动上传</b><span role="status" class="' +
      (up.phase === 'error' ? 'warn' : ready ? 'good-text' : '') + '">' + esc(status[up.phase]) + '</span>' +
      summary + '</div><div class="fl-actions">' + controls + '</div></div>';
  };
  // Only the local manifest and scheduler state are read on page load.
  // The configured on-disk rules can differ from those active in the daemon.
  App.prototype.ruleUpdates = function () {
    if (typeof this.api.rule_status !== 'function') return '';
    var loading = this.state.loading, u = this.ruleInfo || {}, s = this.state.status;
    var known = u.supported === true && !this.failed;
    var job = this.rulePending || u.busy === true;
    var broken = u.auto === true && u.auto_running === false;
    var busy = job || !known || loading || !['idle', 'error'].includes(this.ruleUpload.phase);
    var auto = u.auto === true;
    var state = !known ? '—' : broken ? '自动更新未运行' : auto ? '每日自动更新' : '自动更新已关';
    var source = u.source === 'external' ? '已安装' : u.source === 'builtin' ? '内置' : '本地';
    var local = known ? source + ' v' + num(u.version) + ' · ' + bytes(u.bytes) : '本地规则';
    var remote = known && u.remote_version > 0 ? '远端 v' + num(u.remote_version) + ' · ' +
      num(u.remote_count) + ' 条 · ' + bytes(u.remote_bytes) : '尚无远端信息';
    var checked = known && u.checked_at > 0 ? '上次检查 ' + recordTime(u.checked_at) : '尚未检查';
    var warning = this.ruleError || (u.result === 'error' && u.message) ||
      (broken && '定时任务未运行，请暂停后重新开启自动更新。');
    var recovery = ruleRecovery(s, u);
    var writable = this.canWrite && typeof this.api.rule_update === 'function';
    if (known && recovery.warning)
      warning = recovery.warning + (warning || (writable && u.source === 'builtin' ? '可尝试恢复内置规则。' : ''));
    var progress = { check: '正在检查更新…', apply: '正在验证并安装规则…', restore: '正在恢复内置规则…',
      upload: '正在处理本地规则包…', install: '正在验证并安装上传的规则…',
      auto_on: '正在开启自动更新…', auto_off: '正在暂停自动更新…' };
    var action = this.rulePending || u.action;
    var previewOnly = u.action === 'upload' && u.result === 'success' && this.ruleUpload.phase !== 'ready';
    var message = !known ? (u.failed || this.failed ? '无法获取更新状态，请刷新重试。' : '当前管理组件不支持在线更新。') :
      job ? (Object.prototype.hasOwnProperty.call(progress, action) ? progress[action] : '正在处理…') :
      warning || (previewOnly ? '上次规则包预检已完成，未安装规则。' : u.message) ||
        (u.available ? '有可用更新' : '检查时由路由器联网获取签名清单。');
    var controls = '';
    if (writable) {
      function button(name, label, disabled, primary) {
        return '<button type="button" class="fl-button' + (primary ? ' primary' : '') +
          '" data-fl-action="rule-' + name + '"' + (busy || disabled ? ' disabled' : '') + '>' + label + '</button>';
      }
      controls = '<div class="fl-update-actions">' +
        button('check', '检查更新', false, !u.available) +
        button('apply', '安装更新', u.available !== true, u.available === true) +
        button(auto ? 'auto_off' : 'auto_on', auto ? '暂停自动更新' : '开启自动更新') +
        button('restore', '恢复内置', !recovery.canRestore) + '</div>';
    }
    return '<div class="fl-update"><div class="fl-update-meta">' +
      [local, remote, checked, state].map(function (text) {
        return '<span title="' + esc(text) + '">' + (loading ? skeleton() : esc(text)) + '</span>';
      }).join('') + '</div><div class="fl-update-bottom">' +
      '<div tabindex="-1" data-fl-update-status role="status" class="' + ((!job && warning) || !known ? 'warn' : '') +
      '">' + (loading ? skeleton() : esc(message)) + '</div>' + controls + '</div>' + this.ruleUploadPanel() + '</div>';
  };
  App.prototype.dnsDiagnostics = function (status) {
    var dns = status.dns || {}, loading = this.state.loading;
    if (!loading && (this.failed || !status.dns || dns.enabled !== true || status.mode === 'count')) return '';
    var items = [['可见请求', dns.requests], ['可见应答', dns.responses], ['已配对', dns.matched],
      ['窗口内未见应答', dns.timeout], ['存在歧义', dns.ambiguous], ['已过滤', dns.filtered],
      ['格式异常', dns.malformed], ['未配对应答', dns.unmatched]];
    var windowSize = Number.isSafeInteger(dns.window_ms) && dns.window_ms > 0 ? dns.window_ms / 1000 + ' 秒' : '—';
    return card('DNS 可见性 · UDP/53 <small>窗口 ' + windowSize + '</small>',
      '<div class="fl-dns-values">' + items.map(function (row) {
        return '<div><span>' + row[0] + '</span><b>' + (loading ? skeleton() : num(row[1])) + '</b></div>';
      }).join('') + '</div><p>硬件加速或观察点位置可能导致应答不可见。窗口内未见应答不代表解析失败，配对结果也不能确定应用归属。</p>',
      'fl-dns');
  };
  App.prototype.rules = function () {
    var s = this.state.status || {}, r = s.rules || {}, loading = this.state.loading;
    var services = Array.isArray(this.state.catalog.services) ? this.state.catalog.services : [];
    var categories = Array.from(new Set(services.map(function (x) { return x.category || '其他'; })))
      .sort(function (a, b) { return a.localeCompare(b, 'zh'); });
    if (!loading && !this.failed && !categories.includes(this.ruleCategory)) this.ruleCategory = 'all';
    var rows = this.filterRules(services);
    var options = '<option value="all">全部分类</option>' + categories.map(function (x) {
      return '<option value="' + esc(x) + '"' + (x === this.ruleCategory ? ' selected' : '') + '>' + esc(x) + '</option>';
    }, this).join('');
    var toolbar = '<div class="fl-rule-tools"><select data-fl-rule-category aria-label="规则分类"' +
      (loading ? ' disabled' : '') + '>' + options + '</select>' +
      '<input type="search" data-fl-rule-search aria-label="搜索规则" placeholder="搜索名称、分类或编号" value="' +
      esc(this.ruleSearch) + '"' + (loading ? ' disabled' : '') + '></div>';
    var metrics = [['当前版本', r.version == null ? '—' : 'v' + r.version], ['识别规则', num(r.count)],
      ['服务条目', num(services.length)], ['服务分类', num(categories.length)]];
    var summary = '<div class="fl-rule-metrics">' + metrics.map(function (pair) {
      return '<div><span>' + pair[0] + '</span><strong>' + (loading ? skeleton() : esc(pair[1])) + '</strong></div>';
    }).join('') + '</div>';
    var available = (s.capabilities || {}).policy;
    var sync = loading || this.refreshing ? '正在读取' : this.failed ? '刷新失败' : s.online ? '引擎在线' : '引擎离线';
    return this.heading('规则与诊断', '查看本机规则库、观察损失和未识别原因。',
      '<span class="fl-sync" data-fl-refreshing>' + sync + '</span>') +
      card('当前规则库 <small>分流模块 ' + (available == null ? '—' : available ? '可用' : '未安装') + '</small>',
        summary + this.ruleUpdates(), 'fl-rule-summary') +
      '<div class="fl-grid fl-rule-diagnostics">' + this.capacity(s, true) + this.gaps(s.gaps, true) +
      this.protocols(s.protocols, true) + '</div>' +
      card('服务目录 <small data-fl-rule-count aria-live="polite">' +
        (loading ? '正在读取' : num(rows.length) + ' / ' + num(services.length) + ' 项') + '</small>',
        toolbar + '<div class="fl-rule-pager" data-fl-rule-pager>' + this.rulePager(rows.length) + '</div>' +
        '<div data-fl-rule-catalog tabindex="0" aria-label="服务列表">' + this.ruleCatalogRows(rows) + '</div>',
        'fl-rule-catalog-card') + this.dnsDiagnostics(s);
  };
  // HTTP samples are private and never part of the normal status poll.
  // Drop the whole view and invalidate outstanding RPCs on any loss of access.
  App.prototype.resetHttp = function (error) {
    ++this.httpId;
    if (this.http.tick) clearTimeout(this.http.tick);
    if (this.http.retry) clearTimeout(this.http.retry);
    this.http = { error: error };
  };
  App.prototype.httpVisible = function () {
    return this.active && this.canWrite && this.state.tab === 'capture' &&
      !(scope.document && scope.document.hidden);
  };
  function httpWindow(status) {
    var d = status && status.http_diag;
    if (!d || status.online !== true || d.available !== true || d.capacity !== 64 ||
        !Number.isInteger(d.count) || d.count < 0 || d.count > 64 ||
        !Number.isInteger(d.left) || d.left < 0 || d.left > 300 || typeof d.epoch !== 'string' ||
        (d.left ? !/^[\w.:-]{1,64}$/.test(d.epoch) : d.epoch !== '' || d.count !== 0)) return null;
    return d;
  }
  function httpRemaining(h) {
    return Math.max(0, Math.ceil(((h.until || 0) - Date.now()) / 1000));
  }
  function httpCount(h) {
    var left = httpRemaining(h);
    return '剩余 ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') +
      ' · ' + h.count + ' / 64 条';
  }
  App.prototype.syncHttp = function (status, started) {
    var self = this, d = httpWindow(status), h = this.http;
    if (!this.httpVisible() || !d) return this.resetHttp();
    var until = started + 1000 * d.left;
    if (h.epoch !== d.epoch) this.resetHttp();
    else if (h.until) until = Math.min(until, h.until);
    h = this.http;
    if (d.left && until <= Date.now()) return this.resetHttp('诊断已到期，样本已清空');
    h.available = true;
    h.epoch = d.epoch;
    h.until = d.left ? until : 0;
    h.count = d.count;
    if (!d.left || h.tick) return;
    function tick() {
      if (self.http !== h) return;
      if (!self.httpVisible() || Date.now() >= h.until) {
        self.resetHttp('诊断已到期，样本已清空');
        self.paintHttp();
        return;
      }
      var clock = self.root.querySelector && self.root.querySelector('[data-fl-http-clock]');
      if (clock) clock.textContent = httpCount(h);
      h.tick = setTimeout(tick, Math.min(1000, h.until - Date.now()));
    }
    tick();
  };
  App.prototype.httpAction = async function (op) {
    if (!this.httpVisible() || this.state.loading || this.saving) return;
    var h = this.http, reading = op === 'read', start = op === 'start';
    if (op === 'hide') {
      ++this.httpId;
      h.rows = null;
      h.reading = false;
      return this.paintHttp();
    }
    if (h.op || (!reading && !start && op !== 'stop')) return;
    if (reading) {
      if (this.failed || h.reading || !httpRemaining(h) || typeof this.api.http_samples !== 'function') return;
      var id = ++this.httpId, started = Date.now();
      h.reading = true;
      h.rows = null;
      h.error = '';
      this.paintHttp();
      try {
        var result = await this.call('http_samples');
        if (this.httpId !== id || !this.httpVisible()) return;
        if (!result || result.ok !== true || !Array.isArray(result.rows) || result.rows.length > 64 ||
            result.capacity !== 64 || result.epoch !== h.epoch || !Number.isInteger(result.left) ||
            result.left <= 0 || result.left > 300) throw Error();
        var checked = Date.now(), status = await this.call('status');
        if (this.httpId !== id || !this.httpVisible()) return;
        var d = httpWindow(status);
        if (!d || d.epoch !== h.epoch || !d.left) throw Error();
        h.until = Math.min(h.until, started + result.left * 1000, checked + d.left * 1000);
        if (Date.now() >= h.until) throw Error();
        h.reading = false;
        h.count = d.count;
        h.rows = result.rows;
      } catch (error) {
        if (id !== this.httpId) return;
        this.resetHttp('无法确认本次样本，请刷新');
      }
      return this.paintHttp();
    }
    if (typeof this.api.http_diag !== 'function' ||
        (start && (this.failed || !h.available || h.epoch))) return;
    this.resetHttp();
    var request = this.httpId, self = this;
    this.http.op = op;
    this.paintHttp();
    this.paintSettings();
    function fail(message) {
      self.resetHttp(message);
      self.paintHttp();
      self.paintSettings();
    }
    function current() { return self.httpId === request && self.httpVisible(); }
    async function confirm(retries) {
      if (!current()) return;
      var time = Date.now(), status;
      try { status = await self.call('status'); } catch (error) { /* retry briefly */ }
      if (!current()) return;
      var d = httpWindow(status);
      if (!d || !!d.left !== start) {
        if (!retries) return fail(start ? '开启尚未确认，请刷新' : '停止尚未确认，请刷新');
        self.http.retry = setTimeout(function () { confirm(retries - 1); }, 700);
        return;
      }
      self.syncHttp(status, time);
      self.paintHttp();
      self.paintSettings();
    }
    try {
      var reply = await this.call('http_diag', [start ? 300 : 0]);
      if (!current()) return;
      if (reply && reply.ok === true) return confirm(3);
      if (reply && reply.error === 'memory') return fail('内存不足，未开启诊断');
    } catch (error) { if (!current()) return; }
    fail(start ? '无法确认开启，请刷新' : '无法确认停止，请重试');
  };
  App.prototype.paintHttp = function () {
    if (!this.active || this.state.tab !== 'capture' || !this.root.querySelector) return;
    var panel = this.root.querySelector('[data-fl-http-panel]');
    if (!panel) return;
    var focus = scope.document && scope.document.activeElement;
    var action = focus && panel.contains && panel.contains(focus) && focus.getAttribute('data-fl-action');
    var list = panel.querySelector && panel.querySelector('.fl-http-list');
    panel.innerHTML = this.httpPanel();
    if (action) {
      var button = panel.querySelector('[data-fl-action="' + action + '"]');
      if (button && !button.disabled) button.focus({ preventScroll: true });
    }
    var renewed = list && panel.querySelector('.fl-http-list');
    if (renewed) renewed.scrollTop = list.scrollTop;
  };
  App.prototype.httpPanel = function () {
    var h = this.http, active = this.httpVisible() && httpRemaining(h) > 0;
    var busy = this.state.loading || this.saving || h.op || !this.httpVisible();
    var title = h.op ? '等待核心确认' : this.saving ? '正在应用设置' : h.error || this.failed ? '状态待确认' :
      active ? '诊断中' : h.available ? '已关闭' : '暂不可用';
    var hint = h.op ? (h.op === 'start' ? '正在开启' : '正在停止并清空') :
      h.error || (active ? httpCount(h) : h.available ? '每次开启 5 分钟' :
        !this.state.settings.http ? '请先开启明文 HTTP Host 并保存' : '请检查识别模式与核心状态');
    function button(name, text, disabled, primary) {
      return '<button type="button" class="fl-button' + (primary ? ' primary' : '') +
        '" data-fl-action="http-' + name + '"' + (disabled ? ' disabled' : '') + '>' + text + '</button>';
    }
    var controls = active ? button('read', h.reading ? '读取中…' : h.rows ? '刷新样本' : '查看样本', busy || h.reading, true) :
      button('start', '开启 5 分钟', busy || !h.available || this.failed, true);
    controls += button('stop', '停止并清空', busy || (!active && !h.error && !this.failed));
    var rows = active && h.rows ? '<div class="fl-http-list" role="region" tabindex="0" aria-label="HTTP 请求摘要">' +
      (h.rows.length ? h.rows.map(function (x) {
        var meta = ['路径 ' + num(x.depth) + (x.depth === 32 ? '+' : '') + ' 层', x.ext && '.' + x.ext,
          x.name || '未识别', x.ifindex && '接口 #' + x.ifindex].filter(Boolean).join(' · ');
        return '<div><b>' + esc(x.method) + ' ' + esc(x.host) + '</b><small>' + esc(recordTime(x.last)) +
          '</small><span>' + esc(x.client) + ' (' + esc(x.sport) + ') → ' + esc(x.dst) + ' (80)</span>' +
          '<small>' + esc(meta) + '</small></div>';
      }).join('') : empty('尚未观察到明文请求')) + '</div>' + button('hide', '收起样本', false) : '';
    return '<div class="fl-capture"><div class="fl-capture-status' + (active ? ' active' : '') + '">' +
      (this.state.loading ? skeleton() : '<b aria-live="polite">' + title + '</b><span' +
        (active ? ' data-fl-http-clock' : '') + '>' + esc(hint) + '</span>') +
      '</div><div class="fl-actions">' + controls + '</div>' + rows + '</div>';
  };
  // The one-client window is independent of both ordinary details and the
  // five-minute summary. Only a button press reads a private sample page.
  function traceWindow(status) {
    var d = status && status.trace_diag;
    if (!d || status.online !== true || d.available !== true || typeof d.http_available !== 'boolean' ||
        !Number.isInteger(d.left) || d.left < 0 || d.left > 60 || typeof d.epoch !== 'string' ||
        !Number.isInteger(d.count) || d.count < 0 || d.count > d.capacity ||
        (d.left ? !/^\d{1,20}-\d{1,10}$/.test(d.epoch) || ![32, 64, 128, 256].includes(d.capacity)
          : d.epoch !== '' || d.count || d.capacity !== 0)) return null;
    return d;
  }
  function traceClock(t) {
    return '剩余 ' + httpRemaining(t) + ' 秒 · 已存 ' + t.count + ' / ' + t.capacity + ' 条';
  }
  App.prototype.resetTrace = function (error) {
    ++this.traceId;
    if (this.trace.tick) clearTimeout(this.trace.tick);
    if (this.trace.retry) clearTimeout(this.trace.retry);
    this.trace = { error: error };
  };
  App.prototype.syncTrace = function (status, started, paint) {
    var self = this, d = traceWindow(status), t = this.trace;
    if (!d || !this.httpVisible()) {
      this.resetTrace();
      if (paint) this.paintTrace();
      return;
    }
    var changed = t.epoch !== d.epoch || t.capacity !== d.capacity || t.http !== d.http_available;
    if (changed) {
      this.resetTrace();
      t = this.trace;
      t.epoch = d.epoch;
      t.http = d.http_available;
      t.capacity = d.capacity;
      t.mode = d.http_available ? 'http' : 'udp';
    }
    t.count = d.count;
    t.until = d.left ? Math.min(t.until || Infinity, started + d.left * 1000) : 0;
    if (paint && changed) this.paintTrace();
    if (!d.left) return;
    // Never rebuild an expanded row, change a selected client or move focus
    // when a status poll only reports a new count.
    function tick() {
      if (self.trace !== t) return;
      if (!self.httpVisible() || Date.now() >= t.until) {
        self.resetTrace('窗口已到期，样本已清空');
        self.paintTrace();
        if (self.httpVisible()) self.pollCapture();
        return;
      }
      var clock = self.root.querySelector && self.root.querySelector('[data-fl-trace-clock]');
      if (clock) clock.textContent = traceClock(t);
      t.tick = setTimeout(tick, Math.min(1000, t.until - Date.now()));
    }
    if (t.tick) clearTimeout(t.tick);
    tick();
  };
  App.prototype.stageTrace = function (el) {
    var t = this.trace;
    if (!this.httpVisible() || t.epoch || t.op || this.saving) return;
    var key = el.getAttribute('data-fl-trace-select') || el.getAttribute('data-fl-trace-input');
    if (key === 'device') {
      t.manual = el.value === 'manual';
      t.client = t.manual ? '' : el.value;
    } else if (key === 'mode') {
      t.mode = el.value;
      if (t.mode === 'http') t.port = '';
    } else if (key === 'client' || key === 'port') t[key] = el.value;
    else return;
    t.error = '';
    if (key === 'device' || key === 'mode') {
      this.paintTrace();
      var field = this.root.querySelector('[data-fl-trace-' +
        (key === 'device' && t.manual ? 'input="client"' : 'select="' + key + '"') + ']');
      if (field && field.focus) field.focus({ preventScroll: true });
    } else {
      var hint = this.root.querySelector('[data-fl-trace-hint]');
      if (hint) hint.textContent = this.traceHint();
      var button = this.root.querySelector('[data-fl-action="trace-start"]');
      if (button) button.disabled = !this.traceReady();
    }
  };
  App.prototype.traceReady = function () {
    var t = this.trace;
    return !this.failed && !this.saving && this.httpVisible() && t.epoch === '' && (t.http || t.mode === 'udp') &&
      /^\d{0,5}$/.test(t.port || '') && M.traceFilter(t.mode, t.client, Number(t.port || 0));
  };
  App.prototype.traceHint = function () {
    var t = this.trace;
    if (t.error && !httpRemaining(t)) return t.error;
    if (this.state.loading) return '正在读取';
    if (!this.httpVisible()) return '';
    if (t.op) return t.op === 'start' ? '正在确认开启' : '正在确认停止';
    if (httpRemaining(t)) return traceClock(t);
    if (t.epoch !== '') return '请检查识别模式、核心状态和版本';
    if (t.client && !M.traceAddress(t.client)) return '请输入单个 IPv4 或 IPv6 单播地址';
    if (t.port && (!/^\d{1,5}$/.test(t.port) || !M.tracePort(t.mode, Number(t.port))))
      return '请选择 53、123 或 1024–65535 中允许的 UDP 端口';
    return t.http ? '仅观察选定的 IP，多个接口使用同一地址时可能混入其他设备。' :
      '可单独诊断 UDP。使用 HTTP 前请先启用明文 HTTP Host 并保存。';
  };
  App.prototype.traceAction = async function (op) {
    if (!this.httpVisible() || this.state.loading || this.saving) return;
    var t = this.trace, self = this;
    if (t.op) return;
    if (op === 'hide') {
      ++this.traceId;
      t.reading = false;
      t.pages = t.filter = null;
      t.index = 0;
      return this.paintTrace();
    }
    if (op.indexOf('copy-') === 0) return this.copyTrace(Number(op.slice(5)));
    if (['read', 'prev', 'next'].includes(op)) {
      if (!httpRemaining(t) || this.failed || t.reading || typeof this.api.trace_samples !== 'function') return;
      var index = op === 'read' ? 0 : (t.index || 0) + (op === 'next' ? 1 : -1);
      if (index < 0 || index >= 16 || (op !== 'read' && !t.pages)) return;
      if (op !== 'read' && t.pages[index]) {
        t.index = index;
        return this.paintTrace();
      }
      var before = index ? t.pages[index - 1].next : 0;
      if (index && !before) return;
      var id = ++this.traceId, startTime = Date.now();
      t.reading = true;
      t.error = '';
      if (!index) t.pages = null;
      this.paintTrace();
      try {
        var page = await this.call('trace_samples', [before ? t.epoch : '', before]);
        if (id !== this.traceId || !this.httpVisible()) return;
        if (!M.tracePage(page, t, before)) throw Error();
        var checked = Date.now(), verified = traceWindow(await this.call('status'));
        if (id !== this.traceId || !this.httpVisible()) return;
        if (!verified || verified.epoch !== t.epoch || !verified.left || verified.capacity !== page.capacity ||
            (page.http_capacity && !verified.http_available)) throw Error();
        t.until = Math.min(t.until, startTime + page.left * 1000, checked + verified.left * 1000);
        if (Date.now() >= t.until) throw Error();
        t.count = verified.count;
        t.filter = { mode: page.mode, client: page.client, port: page.port };
        t.reading = false;
        if (!index) t.pages = [];
        if (index && !page.rows.length) {
          t.pages[index - 1].next = 0;
          t.error = '更早的样本已被覆盖，当前页仍可查看。';
        } else {
          t.index = index;
          t.pages.push(page);
        }
      } catch (error) {
        if (id !== this.traceId) return;
        this.resetTrace('无法确认当前样本，已清空本页，请刷新');
      }
      return this.paintTrace();
    }
    var start = op === 'start';
    if ((!start && op !== 'stop') || (start && !this.traceReady()) || typeof this.api.trace_diag !== 'function') return;
    var filter = start ? { mode: t.mode, client: t.client, port: Number(t.port || 0) } : null;
    this.resetTrace();
    var request = this.traceId;
    this.trace.op = op;
    this.paintTrace();
    this.paintSettings();
    function current() { return self.traceId === request && self.httpVisible(); }
    function fail(message) {
      self.resetTrace(message);
      self.paintTrace();
      self.paintSettings();
    }
    async function confirm(retries) {
      if (!current()) return;
      var time = Date.now(), status;
      try { status = await self.call('status'); } catch (e) { /* retry briefly */ }
      if (!current()) return;
      var d = traceWindow(status);
      if (!d || !!d.left !== start) {
        if (!retries) return fail(start ? '开启尚未确认，请刷新' : '停止尚未确认，请重试');
        self.trace.retry = setTimeout(function () { confirm(retries - 1); }, 700);
        return;
      }
      self.syncTrace(status, time);
      self.trace.filter = filter;
      self.paintTrace();
      self.paintSettings();
    }
    try {
      var result = await this.call('trace_diag', [start ? 60 : 0, start ? filter.mode : '',
        start ? filter.client : '', start ? filter.port : 0]);
      if (!current()) return;
      if (result && result.ok === true) return confirm(3);
      var errors = { memory: '可用内存不足，未开启', active: '已有诊断窗口，请刷新查看',
        invalid: '客户端或 UDP 端口无效', udp_unavailable: '当前接口无法采集 UDP，可改用单独的 HTTP 诊断' };
      if (start && result && Object.prototype.hasOwnProperty.call(errors, result.error)) return fail(errors[result.error]);
    } catch (error) { if (!current()) return; }
    fail(start ? '无法确认开启，请刷新检查核心状态' : '无法确认停止，请重试');
  };
  App.prototype.copyTrace = async function (number) {
    var t = this.trace, page = t.pages && t.pages[t.index], row = page && page.rows[number];
    if (!this.httpVisible() || !httpRemaining(t) || !row || !Number.isInteger(number)) return;
    var doc = scope.document, button = this.root.querySelector('[data-fl-action="trace-copy-' + number + '"]');
    if (!button || !button.closest('details[open]')) return;
    try {
      if (scope.isSecureContext && scope.navigator && scope.navigator.clipboard)
        await scope.navigator.clipboard.writeText(row.detail);
      else {
        // Router UIs often use HTTP. Select only the existing, escaped text.
        var selection = scope.getSelection(), range = doc.createRange();
        range.selectNodeContents(button.closest('details').querySelector('pre'));
        selection.removeAllRanges();
        selection.addRange(range);
        if (!doc.execCommand('copy')) throw Error();
        selection.removeAllRanges();
      }
      if (t === this.trace && this.httpVisible()) button.textContent = '已复制';
    } catch (error) {
      if (t === this.trace && this.httpVisible()) button.textContent = '请手动复制';
    }
  };
  App.prototype.paintTrace = function () {
    if (!this.active || this.state.tab !== 'capture' || !this.root.querySelector) return;
    var panel = this.root.querySelector('[data-fl-trace-panel]');
    if (panel) panel.innerHTML = this.tracePanel();
  };
  App.prototype.tracePanel = function () {
    var t = this.trace, active = this.httpVisible() && httpRemaining(t) > 0;
    var busy = this.state.loading || this.saving || !!t.op || !this.httpVisible();
    var disabled = busy || this.failed || t.epoch !== '' ? ' disabled' : '';
    var title = t.op ? '等待核心确认' : active ? '诊断中' : t.error || this.failed ? '状态待确认' :
      t.epoch === '' ? '已关闭' : '暂不可用';
    var inputs = '', controls = '', output = '';
    function button(name, text, blocked, primary) {
      return '<button type="button" class="fl-button' + (primary ? ' primary' : '') +
        '" data-fl-action="trace-' + name + '"' + (blocked ? ' disabled' : '') + '>' + text + '</button>';
    }
    function option(value, text, selected, blocked) {
      return '<option value="' + esc(value) + '"' + (selected ? ' selected' : '') +
        (blocked ? ' disabled' : '') + '>' + esc(text) + '</option>';
    }
    if (!active) {
      var choices = [], seen = new Set(), info = this.state.deviceInfo || {};
      if (!disabled && info.device_epoch && String(info.device_epoch) === String(this.state.status.device_epoch) &&
          (!info.interface || info.interface === this.state.status.interface) && Array.isArray(info.devices))
        info.devices.forEach(function (d) {
          var key = d && M.traceAddress(d.ip);
          if (!key || seen.has(key)) return;
          seen.add(key);
          var label = d.alias || d.hostname || '';
          choices.push(option(d.ip, (label ? label + ' · ' : '') + d.ip, !t.manual && t.client === d.ip));
        });
      var manual = !choices.length || t.manual || (t.client && !seen.has(M.traceAddress(t.client)));
      var device = choices.length ? '<select data-fl-trace-select="device" aria-label="选择客户端"' + disabled + '>' +
        option('', '选择设备或手动输入', !t.client && !manual, true) + choices.join('') +
        option('manual', '手动输入 IP', manual) + '</select>' : '';
      if (manual) device += '<input type="text" autocomplete="off" spellcheck="false" maxlength="45"' +
        ' data-fl-trace-input="client" aria-label="客户端 IP" placeholder="单个 IPv4 或 IPv6 地址" value="' +
        esc(t.client) + '"' + disabled + '>';
      var protocol = '<select data-fl-trace-select="mode" aria-label="诊断协议"' + disabled + '>' +
        option('http', 'HTTP · TCP/80', t.mode === 'http', !t.http) +
        option('udp', 'UDP', t.mode === 'udp', false) +
        option('both', 'HTTP + UDP', t.mode === 'both', !t.http) + '</select>';
      var port = '<input type="text" inputmode="numeric" maxlength="5" autocomplete="off" data-fl-trace-input="port"' +
        ' aria-label="UDP 目标端口" placeholder="' + (t.mode === 'http' ? '不适用' : '默认 53 / 123 / 1900 / 3478') +
        '" value="' + esc(t.port) + '"' + (t.mode === 'http' ? ' disabled' : disabled) + '>';
      inputs = '<div class="fl-trace-inputs"><div><span>客户端 IP</span>' + device + '</div>' +
        '<div><span>诊断协议</span>' + protocol + '</div><div><span>UDP 目标端口</span>' + port + '</div></div>';
      controls = button('start', '开启 60 秒', busy || !this.traceReady(), true);
    } else {
      if (t.filter && !t.pages) title += ' · ' + esc(t.filter.client);
      controls = button('read', t.reading ? '读取中…' : t.pages ? '刷新样本' : '查看样本', busy || t.reading, true);
    }
    controls += button('stop', '停止并清空', busy || (!active && !t.error && !this.failed));
    if (active && (t.pages || t.reading)) controls += button('hide', '收起样本', false);
    var page = active && t.pages && t.pages[t.index];
    if (page) {
      var stats = [page.client, page.http_capacity && 'HTTP 容量 ' + page.http_capacity + ' · 覆盖 ' + page.http_evicted,
        page.udp_capacity && 'UDP 容量 ' + page.udp_capacity + ' · 覆盖 ' + page.udp_evicted,
        page.udp_capacity && 'UDP 出队 ' + page.udp_dequeued, page.udp_rejected && '解码跳过 ' + page.udp_rejected,
        page.udp_limited && '限速跳过 ' + page.udp_limited, page.udp_dropped && '队列丢弃 ' + page.udp_dropped];
      var data = page.rows.map(function (row, i) {
        var caption = [row.protocol, row.summary, row.host].filter(Boolean).join(' · ');
        var endpoint = row.client + ' (' + row.sport + ') → ' + row.dst + ' (' + row.port + ')';
        return '<details><summary><b>' + esc(caption) + '</b><small>' + esc(recordTime(row.last)) +
          '</small></summary><small>' + esc(endpoint) + (row.redacted ? ' · 已隐藏字段' : '') +
          (row.truncated ? ' · 已截断' : '') + '</small><pre>' + esc(row.detail) + '</pre>' +
          button('copy-' + i, '复制本条摘要', !row.detail) + '</details>';
      }).join('');
      output = '<div class="fl-trace-stats">' + stats.filter(Boolean).map(function (s) {
        return '<span>' + esc(s) + '</span>';
      }).join('') + '</div><div class="fl-trace-list" role="region" aria-label="明文诊断样本">' +
        (data || empty('尚未观察到符合条件的明文请求')) + '</div>' +
        '<div class="fl-actions fl-trace-pages">' + button('prev', '上一页', t.reading || !t.index) +
        '<span>第 ' + (t.index + 1) + ' 页</span>' + button('next', '下一页', t.reading || !page.next) + '</div>';
    }
    return inputs + '<div class="fl-trace-toolbar"><div class="fl-capture-status' + (active ? ' active' : '') + '">' +
      (this.state.loading ? skeleton() : '<b aria-live="polite">' + title + '</b><span data-fl-trace-hint' +
       (active ? ' data-fl-trace-clock' : '') + '>' + esc(this.traceHint()) + '</span>') +
      '</div><div class="fl-actions">' + controls + '</div></div>' +
      (active && t.error ? '<p role="status">' + esc(t.error) + '</p>' : '') + output;
  };
  App.prototype.budgetSummary = function (budget) {
    if (this.state.loading) return skeleton('75%') + '<br>' + skeleton('62%');
    if (!budget.supported) return '当前版本保留最近 256 条。升级核心和管理组件后可调整容量。';
    var ram = budget.available == null ? '内存信息不足，使用保守上限' :
      '可用内存 ' + bytes(budget.available) + ' / ' + bytes(budget.total);
    var over = !budget.allowed ? '所选容量超出上限，请重选。' : budget.selected > budget.max ?
      '保留原设置，开启时按可用内存降档。' : '开启时复核内存，关闭后释放。';
    return '<span>' + ram + ' · 上限 ' + num(budget.max) + ' 条</span><span>明细数组约 ' +
      bytes(budget.budget) + (budget.browse ? '，浏览快照常驻上限 ' + bytes(budget.browse) : '') +
      '。' + over + '</span>';
  };
  App.prototype.retentionSummary = function (budget) {
    var status = this.state.status, active = !this.failed && !this.recordError && status.detail_left > 0;
    var capacity = this.state.loading ? skeleton() : num(active ? budget.actual : budget.selected) + ' 条';
    var count = active && Number.isSafeInteger(status.detail_count) ? ' · 已存 ' + num(status.detail_count) : '';
    return '<div><b>7 天</b><span>每次开启时长</span></div><div><b>' + capacity +
      '</b><span>' + (active ? '实际容量' : '计划容量') + count + '</span></div>';
  };
  App.prototype.capture = function () {
    var set = this.captureValues(), loading = this.state.loading;
    var dirty = Object.keys(this.captureDraft).length > 0;
    var busy = loading || this.saving || this.failed || this.refreshing;
    var learning = (this.state.status.capabilities || {}).policy === true;
    var budget = M.detailBudget(this.state.settings, this.state.status, set.detail_rows);
    var capacities = [['auto', '自动 · 推荐 ' + num(budget.recommended) + ' 条']];
    M.detailSizes.forEach(function (size) {
      if (size <= budget.max || String(size) === set.detail_rows || String(size) === this.state.settings.detail_rows)
        capacities.push([String(size), num(size) + ' 条' + (size > budget.max ? ' · 受限' : ''), size > budget.max]);
    }, this);
    if (!budget.supported) {
      set.detail_rows = '256';
      capacities = [['256', '256 条 · 兼容模式']];
    }
    var multiple = interfaceNames(set.interface).length > 1;
    var ifaceRows = this.observers ? [] : observerInterfaces(this.interfaces, set.interface, this.state.settings.interface);
    var modes = [['observe', '识别并统计'], ['count', '仅计数']];
    var profiles = [['tiny', 'tiny · 1,024 流'], ['small', 'small · 4,096 流'],
      ['medium', 'medium · 8,192 流'], ['large', 'large · 65,536 流']];
    function field(key, title, help, options) {
      var control, value = set[key], disabled = busy || (key === 'detail_rows' && !budget.supported) || (key === 'learning' && multiple) ||
        (set.mode === 'count' && (key === 'learning' || key === 'http'));
      var attrs = ' data-fl-' + key + ' data-fl-setting="' + key + '" aria-label="' + title +
        '" aria-describedby="fl-' + key + '-help"' + (disabled ? ' disabled' : '');
      if (loading) control = skeleton(options ? '100%' : '38px');
      else if (key === 'learning' && !learning) control = pill('不可用');
      else if (options) {
        var prompt = key === 'interface' ? '请选择观察接口' : '请选择';
        var blank = options.some(function (pair) { return value === pair[0]; }) ? '' :
          '<option value="" selected disabled>' + prompt + '</option>';
        control = '<select' + attrs + '>' + blank + options.map(function (pair) {
          return '<option value="' + esc(pair[0]) + '"' + (value === pair[0] ? ' selected' : '') +
            (pair[2] ? ' disabled' : '') + '>' + esc(pair[1]) + '</option>';
        }).join('') + '</select>';
      } else {
        control = '<span class="fl-switch"><input type="checkbox"' + attrs +
          (value === true ? ' checked' : '') + '><span></span></span>';
      }
      var tag = key === 'learning' && !learning ? 'div' : 'label';
      return '<' + tag + ' class="fl-setting' + (options ? ' fl-select-setting' : '') + '">' +
        '<span><b>' + title + '</b><small id="fl-' + key + '-help">' + esc(help) + '</small></span>' +
        control + '</' + tag + '>';
    }
    function group(title, controls, status) {
      return '<section class="fl-settings-group" aria-label="' + title + '"><div class="fl-card-title">' + title +
        (status || '') + '</div>' + controls + '</section>';
    }
    var scope = field('enabled', '识别引擎', '统计所选接口可见的连接。') +
      (this.observers ? this.interfacePicker(set.interface, busy) :
        field('interface', '观察接口', loading ? '通常选择连接局域网设备的网桥。' : this.interfaceHelp(set.interface),
          ifaceRows.map(function (row) { return [row.name, row.label]; })));
    var recognition = field('mode', '工作模式', '仅计数时不识别应用，也不学习。', modes) +
      field('learning', '后续连接学习', learningHelp(multiple, learning)) +
      field('http', '明文 HTTP Host', '提取域名可能接触敏感请求头。');
    var limits = field('profile', '资源档位', '流表容量越大，所需内存越多。', profiles) +
      field('detail_rows', '明细容量', '限制全网保留的连接记录条数。', capacities) +
      '<div data-fl-budget class="fl-budget" aria-live="polite">' + this.budgetSummary(budget) + '</div>';
    var contents = group('观察范围', scope, '<small data-fl-refreshing aria-live="polite">' + this.settingStatus() + '</small>') +
      group('识别方式', recognition) + group('资源与容量', limits);
    var actions = '<div class="fl-settings-footer"><p>保存会重启或停止引擎，重置统计并清空明细。</p>' +
      '<div class="fl-actions"><button type="button" class="fl-button" data-fl-action="reset-settings"' +
      (busy || !dirty ? ' disabled' : '') + '>撤销修改</button>' +
      '<button type="button" class="fl-button primary" data-fl-action="configure"' +
      (busy || !dirty || !budget.allowed || this.detailPending || this.http.op || this.trace.op || !this.validInterfaces(set.interface, set.enabled) ? ' disabled' : '') + '>保存并应用</button></div></div>';
    var detail = '<div data-fl-detail>' + this.detailPanel() + '</div>' +
      '<div class="fl-retention" data-fl-retention>' + this.retentionSummary(budget) + '</div>' +
      '<div class="fl-privacy-note"><b>记录范围</b><p>可能包含客户端、目标 IP、端口和识别证据。识别模式下还可能包含域名。</p>' +
      '<b>保留方式</b><p>默认关闭。新记录覆盖最旧的明细。' +
      (loading || budget.browse ? '翻页时保留浏览快照，空闲 5 分钟后释放。全网小时统计最多保留 7 天，不含地址和域名。' : '') +
      '到期、停止或重启后清空。</p></div>' +
      this.link('unknown', '查看和导出明细 →');
    return '<div class="fl-settings-page">' +
      this.heading('采集与隐私', '观察设置需保存，明细开关独立。') +
      '<div class="fl-grid fl-settings-layout"><div class="fl-card fl-settings-card">' + contents + actions + '</div>' +
      '<div class="fl-privacy-stack">' + card('明细留存 <small>独立开关</small>', detail, 'fl-privacy-card') +
      card('HTTP 诊断 <small>仅限明文 · TCP/80</small>',
        '<div data-fl-http-panel>' + this.httpPanel() + '</div>' +
        '<p>默认关闭。仅在内存中保留最近 64 个新连接的首个请求摘要，含两端 IP 和端口、域名、方法、路径层数和常见扩展名。</p>' +
        '<p>不保留路径原文、参数、Cookie、凭据或正文，不解密 HTTPS。停止、到期或重启即清空。</p>',
        'fl-privacy-card fl-http-card') + '</div>' +
      card('明文诊断 <small>单个客户端 · 60 秒</small>',
        '<div data-fl-trace-panel>' + this.tracePanel() + '</div>' +
        '<p>默认关闭。仅在内存保留最近的请求摘要，HTTP 和 UDP 各 32 至 128 条。脱敏后仍可能包含敏感域名、地址和参数。</p>' +
        '<p>不解密 TLS、QUIC、DoH 或 DoT。ECH、硬件加速和观察接口都会限制可见范围。停止、到期或重启即清空。</p>',
        'fl-trace-card') + '</div></div>';
  };
  App.prototype.detailPanel = function () {
    var busy = this.detailPending;
    var unknown = this.failed || this.recordError;
    var left = unknown || this.stopRequested ? 0 : this.state.status.detail_left || 0;
    var blocked = busy || this.saving || this.state.loading || (this.failed && !this.stopRequested);
    var warning = this.state.status.detail_error === 'memory' ? '内存不足，已停用明细。识别引擎可继续运行。' :
      this.state.status.detail_error === 'reduced' ? '内存受限，已降低实际容量，保留原设置。' : '';
    var title = busy ? '等待核心确认' : this.stopRequested ? '停止尚未确认' :
      this.saving ? '正在应用设置' : unknown ? '状态未知' : (left > 0 ? '已开启' : '已关闭');
    var subtitle = busy ? (busy === 'start' ? '正在开启' : '正在停止并清空') :
      this.stopRequested ? '请检查服务状态或重试停止' : this.saving ? '正在更新引擎状态' :
      unknown ? '将自动重试，也可手动刷新' : left > 0 ? '剩余 ' + duration(left) :
      !this.state.settings.enabled ? '请先启用识别引擎并保存' : '未保存逐条记录';
    return '<div class="fl-capture"><div class="fl-capture-status' +
      (!blocked && !unknown && !this.stopRequested && left > 0 ? ' active' : '') + '" aria-live="polite">' +
      (this.state.loading ? skeleton() : '<b>' + title + '</b><span>' + esc(subtitle) + '</span>') +
      '</div><div class="fl-actions"><button type="button" class="fl-button primary" data-fl-action="capture-start"' +
      (!blocked && !unknown && !this.stopRequested && this.state.settings.enabled ? '' : ' disabled') +
      '>' + (left > 0 ? '续至 7 天' : '开启 7 天') + '</button>' +
      '<button type="button" class="fl-button" data-fl-action="capture-stop"' +
      (blocked ? ' disabled' : '') + '>停止并清空</button></div>' +
      (warning && !busy && !unknown ? '<p class="fl-capacity-warning">' + warning + '</p>' : '') + '</div>';
  };
  scope.FlowLoomUI = { mount: function (root, api, opts) { var app = new App(root, api, opts); root._flowloom = app; return root; } };
})(window);
