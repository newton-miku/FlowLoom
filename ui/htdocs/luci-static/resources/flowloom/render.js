// SPDX-License-Identifier: GPL-2.0-only
(function (scope) {
  'use strict';
  var M = scope.FlowLoomModel || {};
  var tabs = [["overview","概览"],["services","服务与设备"],["unknown","其他 / 未识别"],["routes","线路与分流"],["rules","规则与诊断"],["capture","采集与隐私"]];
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
  var lease = function (status) {
    var left = status && status.detail_left;
    return Number.isInteger(left) && left >= 0 && left <= 604800 ? left : null;
  };

  function App(root, api, opts) {
    this.root = root; this.api = api || {}; this.opts = opts || {}; this.canWrite = this.opts.canWrite !== false;
    this.dark = false; this.timer = null; this.active = true;
    this.refreshId = 0; this.detailId = 0; this.detailPending = ''; this.stopRequested = false;
    this.expiryTimer = null; this.confirmTimer = null; this.expires = 0;
    this.state = { tab: 'overview', status: {}, records: {}, policy: {}, settings: {}, catalog: {}, notice: '', loading: true };
    this.draft = null; this.preview = ''; this.builderValues = {}; this.recordMode = 'all'; this.recordSearch = '';
    this._bind(); this.refresh();
  }
  App.prototype._bind = function () {
    var self = this;
    this.root.classList.add('fl-root');
    this.root.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-fl-tab]');
      if (t) {
        self.state.tab = t.getAttribute('data-fl-tab');
        self.state.records = {};
        self.render();
        if (self.state.tab === 'unknown' || self.state.tab === 'capture') self.readDetails();
        return;
      }
      var a = e.target.closest && e.target.closest('[data-fl-action]'); if (a) Promise.resolve(self.action(a.getAttribute('data-fl-action'))).catch(function (err) {
        self.state.notice = '操作失败：' + (err.message || err);
        self.render();
      });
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
      if (e.target.matches('[data-fl-record-search]')) { self.recordSearch = e.target.value; self.renderRecordsBody(); }
    });
    this.root.addEventListener('change', function (e) {
      if (e.target.matches('[data-fl-record-mode]')) { self.recordMode = e.target.value; self.renderRecordsBody(); }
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
    var id = ++this.refreshId, detail = this.detailId, tab = this.state.tab;
    var status, catalog;
    return Promise.all([this.call('status'), this.call('catalog')]).then(function (a) {
      status = normalize(a[0]); catalog = normalize(a[1]);
      if (!self.active || id !== self.refreshId || !self.canWrite) return [];
      // An optional policy package can be installed or removed while the
      // recognition daemon remains up. Its startup snapshot can be stale.
      var reads = [self.call('settings'), self.call('policy').catch(function () {
        return { error: '无法读取策略状态，请检查策略服务和权限' };
      })];
      return Promise.all(reads);
    }).then(function (a) {
      if (!self.active || id !== self.refreshId) return;
      if (self.detailPending || detail !== self.detailId || self.stopRequested)
        status = Object.assign({}, status, { detail_left: self.state.status.detail_left || 0 });
      self.state.status = status; self.state.catalog = catalog;
      if (self.canWrite && a && a.length) {
        self.state.settings = normalize(a[0]); self.state.policy = normalize(a[1]);
        if (typeof self.state.policy.installed === 'boolean') {
          var capabilities = self.state.status.capabilities || {};
          self.state.status.capabilities = Object.assign({}, capabilities, { policy: self.state.policy.installed });
        }
      }
      var first = self.state.loading;
      self.state.loading = false;
      if (first || self.state.tab === tab) self.render();
      if (!self.timer) self.timer = setInterval(function () {
        if (['overview', 'services', 'rules'].indexOf(self.state.tab) >= 0) self.refresh();
        else if (self.state.tab === 'unknown' || (self.state.tab === 'capture' && self.expires)) self.readDetails();
      }, 15000);
      if (self.state.tab === 'unknown' && detail === self.detailId) return self.readDetails();
    }).catch(function (e) {
      if (!self.active || id !== self.refreshId) return;
      self.state.loading = false; self.state.notice = '读取失败：' + (e.message || e);
      if (detail === self.detailId) self.clearRecords();
      self.render();
    });
  };
  App.prototype.action = function (name) {
    var self = this, s = this.state;
    if (name === 'refresh') return s.tab === 'unknown' ? this.readDetails() : this.refresh();
    if (name === 'theme') { this.dark = !this.dark; this.render(); return; }
    if (!this.canWrite) return;
    if (name === 'export') return this.readDetails(true);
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
  App.prototype.readDetails = function (download, retries) {
    if (!this.active || !this.canWrite || (this.detailPending && retries == null)) return;
    var self = this, id = ++this.detailId, started = Date.now();
    var current = function () { return self.active && self.detailId === id; };
    return this.call('status').then(function (status) {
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
          if (download) self.exportRows();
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
  App.prototype.exportRows = function () {
    if (!this.active || !this.canWrite || this.detailPending || this.stopRequested || Date.now() >= this.expires) return;
    var rows = M.matchRecords ? M.matchRecords((this.state.records || {}).rows || [], this.recordMode, this.recordSearch) : ((this.state.records || {}).rows || []);
    if (!rows.length) { this.state.notice = '当前筛选没有可导出的记录。'; return; }
    var data = M.serialize ? M.serialize(rows, 'csv') : '';
    var blob = new Blob([data], {type: 'text/csv;charset=utf-8'}), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'flowloom-records.csv'; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };
  App.prototype.render = function () {
    var self = this, s = this.state.status || {}, readonly = !this.canWrite;
    var policyEnabled = s.capabilities && s.capabilities.policy === true;
    var shown = tabs.filter(function (t) { return t[0] !== 'routes' || (!readonly && policyEnabled); });
    if (readonly) shown = shown.filter(function (t) { return t[0] === 'overview' || t[0] === 'services' || t[0] === 'rules'; });
    if (shown.every(function (t) { return t[0] !== self.state.tab; })) this.state.tab = 'overview';
    var nav = shown.map(function (t) { return '<button class="fl-tab ' + (self.state.tab === t[0] ? 'active' : '') + '" data-fl-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('');
    var body = this.state.loading ? '<div class="fl-loading">正在读取快照…</div>' : this.renderTab();
    var perm = readonly ? '<div class="fl-notice warn">当前会话只有只读权限，逐条记录、策略和采集设置不会请求。</div>' : '';
    this.root.innerHTML = '<div class="fl-shell' + (this.dark ? ' fl-dark' : '') + '"><header class="fl-header"><div><div class="fl-brand"><span class="fl-logo">F</span>' + esc(this.opts.title || 'FlowLoom') + '</div><div class="fl-subtitle">应用识别 · 连接级多 WAN 选路</div></div><div class="fl-header-actions">' + pill(s.online === true ? '运行中' : '离线', s.online === true ? 'ok' : 'warn') + '<button class="fl-icon-button" data-fl-action="theme" aria-label="切换主题">◐</button><button class="fl-icon-button" data-fl-action="refresh" aria-label="刷新">↻</button></div></header><nav class="fl-tabs">' + nav + '</nav><main class="fl-main">' + perm + '<div class="fl-notice" data-fl-notice role="status"' + (this.state.notice ? '' : ' hidden') + '>' + esc(this.state.notice) + '</div>' + body + '</main><footer class="fl-footer">FlowLoom 0.1 · 本地快照 · 明细默认关闭 · 快照年龄 ' + esc(duration(s.age)) + '</footer></div>';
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
  App.prototype.overview = function () {
    var s = this.state.status || {}, st = s.stats || {}, r = s.rules || {};
    return '<div class="fl-section-head"><div><h1>概览</h1><p>只读取引擎快照，不遍历整张连接跟踪表。</p></div>' + pill(s.online === true ? (s.mode === 'count' ? '仅计数' : '观察') : '离线', s.online === true ? 'ok' : 'warn') + '</div><div class="fl-grid metrics">' +
      metric('已观察连接', num(st.flows), '流级快照') + metric('已识别连接', num(st.known), '含端点规则', 'good') + metric('其他 / 未识别', num(st.unknown), '可按域名/IP导出', st.unknown ? 'attention' : '') + metric('观察损失事件', num(st.dropped), '含采样限额，详见规则与诊断', st.dropped ? 'attention' : '') + '</div>' +
      card('运行状态', '<div class="fl-status-grid"><div><span>引擎版本</span><strong>' + esc(s.version || '—') + '</strong></div><div><span>接口</span><strong>' + esc(s.interface || '—') + '</strong></div><div><span>资源档位</span><strong>' + esc(s.profile || '—') + '</strong></div><div><span>规则版本</span><strong>' + esc(r.version == null ? '—' : r.version) + ' · ' + num(r.count) + ' 项</strong></div><div><span>明细状态</span><strong>' + (s.detail_left > 0 ? '已开启 · 剩余 ' + duration(s.detail_left) : '未开启') + '</strong></div><div><span>学习</span><strong>' + (s.learning ? '已启用' : '关闭') + '</strong></div></div>') +
      '<div class="fl-grid two">' + card('流量计数', '<div class="fl-bars"><div><span>上行</span><b>' + bytes(st.up_bytes) + '</b></div><div><span>下行</span><b>' + bytes(st.down_bytes) + '</b></div><div><span>报文</span><b>' + num(st.packets) + '</b></div></div>') + card('识别提示', this.reasons(s.reasons || [])) + '</div>';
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
  App.prototype.services = function () {
    var s = this.state.status || {}, services = s.services || [], devices = s.devices || [];
    var rows = services.length ? services.map(function (x) { return '<tr><td><strong>' + esc(x.name) + '</strong><small>#' + esc(x.id) + '</small></td><td>' + num(x.flows) + '</td><td>' + bytes(x.up_bytes) + '</td><td>' + bytes(x.down_bytes) + '</td></tr>'; }).join('') : '<tr><td colspan="4">' + empty('暂无服务结果') + '</td></tr>';
    var drows = devices.length ? devices.map(function (x) { return '<tr><td><strong>' + esc(x.client || '未知设备') + '</strong></td><td>' + num(x.flows) + '</td><td>' + bytes(x.up_bytes) + '</td><td>' + bytes(x.down_bytes) + '</td></tr>'; }).join('') : '<tr><td colspan="4">' + empty('暂无设备摘要') + '</td></tr>';
    return '<div class="fl-section-head"><div><h1>服务与设备</h1><p>服务端点和客户端分别统计，避免把域名误显示成应用。</p></div></div>' + card('服务结果', '<div class="fl-table-wrap"><table><thead><tr><th>服务</th><th>流</th><th>上行</th><th>下行</th></tr></thead><tbody>' + rows + '</tbody></table></div>') + card('设备摘要', '<div class="fl-table-wrap"><table><thead><tr><th>客户端</th><th>流</th><th>上行</th><th>下行</th></tr></thead><tbody>' + drows + '</tbody></table></div>');
  };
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
          var x = g.row;
          return '<span class="fl-service-chip"><b>' + esc(x.host || x.dst) + ' · ' +
            num(g.count) + ' 条</b><small>' + esc(x.client + ' → ' + x.dst + ' · ' +
            String(x.proto).toUpperCase() + '/' + x.port) + '</small><small>' +
            esc(reason(x.reason)) + ' · ' + esc(evidence(x.evidence)) + '</small></span>';
        }).join('') + '</div>';
    }
    var body = filtered.length ? filtered.map(function (x) { return '<tr><td>' + esc(x.client || '—') + '</td><td><strong>' + esc(x.name || x.host || x.dst || '—') + '</strong><small>' + esc([x.name && x.host, (x.name || x.host) && x.dst].filter(Boolean).join(' · ')) + '</small></td><td>' + esc(String(x.proto || '').toUpperCase()) + ' / ' + esc(x.port == null ? '' : x.port) + '<small>源端口 ' + esc(x.sport == null ? '—' : x.sport) + '</small></td><td>' + pill(reason(x.reason), x.id > 0 ? 'ok' : 'attention') + '</td><td>' + esc(evidence(x.evidence)) + '</td><td>' + num(x.flows) + '</td></tr>'; }).join('') : '<tr><td colspan="6">' + empty('当前筛选没有记录。明细默认关闭，请在采集中按时限开启。') + '</td></tr>';
    return '<div class="fl-section-head"><div><h1>其他 / 未识别</h1><p>支持域名、目标 IP、端口、协议、客户端和原因检索。腾讯云与阿里云公共 DNS 由端点规则归并。</p></div><button class="fl-button primary" data-fl-action="export">导出当前 CSV</button></div>' +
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
    return warning + '<div class="fl-section-head"><div><h1>线路与分流</h1><p>新连接按策略选线，已有连接保留原有连接跟踪标记。' + takeover + '</p></div><div class="fl-actions"><button class="fl-button" data-fl-action="route-plan">预览</button><button class="fl-button primary" data-fl-action="route-apply">应用</button><button class="fl-button danger" data-fl-action="route-stop">停止接管</button></div></div>' + card('线路状态', '<div class="fl-table-wrap"><table><thead><tr><th>线路</th><th>健康</th><th>选路次数</th><th>发送</th><th>接收</th></tr></thead><tbody>' + rows + '</tbody></table></div>') + preview + card('基础配置器', builder) + card('高级策略文本', '<p class="fl-help">先生成或手工编辑，预览成功后再应用。示例使用文档保留网段，请换成实际地址和接口。基础配置未设置主动探测，主备切换需另行添加 probe 行。</p><textarea class="fl-code" data-fl-route-config spellcheck="false">' + esc(cfg) + '</textarea>');
  };
  App.prototype.rules = function () {
    var s = this.state.status || {}, c = this.state.catalog || {}, services = c.services || [], r = s.rules || {};
    return '<div class="fl-section-head"><div><h1>规则与诊断</h1><p>规则库版本和服务目录来自本机引擎，未携带个人流量记录。</p></div></div>' + card('当前规则库', '<div class="fl-rule-hero"><div><strong>' + esc(r.version == null ? '—' : r.version) + '</strong><span>发行版本</span></div><div><strong>' + num(r.count) + '</strong><span>条目</span></div><div><strong>' + (s.capabilities && s.capabilities.policy ? '可用' : '未启用') + '</strong><span>策略模块</span></div></div>') + this.capacity(s) + this.gaps(s.gaps) + card('服务目录', services.length ? '<div class="fl-chip-list">' + services.map(function (x) { return '<span class="fl-service-chip"><b>' + esc(x.name) + '</b><small>' + esc(x.category || '其他') + ' · #' + esc(x.id) + '</small></span>'; }).join('') + '</div>' : empty('目录为空'));
  };
  App.prototype.capture = function () {
    var set = this.state.settings || {};
    var learning = this.state.status.capabilities && this.state.status.capabilities.policy === true;
    return '<div class="fl-section-head"><div><h1>采集与隐私</h1><p>新安装默认关闭识别观察。勾选“开启识别观察”并保存后会立即启动核心服务，取消勾选并保存会立即停止。明细仅在本机保留最近 256 条，达到上限后覆盖旧记录。到期或重启清空，默认关闭。</p></div></div>' + card('基础设置', '<div class="fl-form-grid"><label class="fl-switch"><input type="checkbox" data-fl-enabled ' + (set.enabled ? 'checked' : '') + '><span></span>开启识别观察</label><label>观察接口<input data-fl-interface value="' + esc(set.interface || 'br-lan') + '"></label><label>资源档位<select data-fl-profile><option value="tiny" ' + (set.profile === 'tiny' ? 'selected' : '') + '>tiny · 1,024 流</option><option value="small" ' + (set.profile === 'small' ? 'selected' : '') + '>small · 4,096 流</option><option value="medium" ' + (set.profile === 'medium' ? 'selected' : '') + '>medium · 8,192 流</option><option value="large" ' + (set.profile === 'large' ? 'selected' : '') + '>large · 65,536 流</option></select></label><label>模式<select data-fl-mode><option value="observe" ' + (set.mode === 'observe' ? 'selected' : '') + '>观察</option><option value="count" ' + (set.mode === 'count' ? 'selected' : '') + '>仅计数</option></select></label>' + (learning ? '<label class="fl-switch"><input type="checkbox" data-fl-learning ' + (set.learning ? 'checked' : '') + '><span></span>后续连接允许学习</label>' : '') + '<label class="fl-switch"><input type="checkbox" data-fl-http ' + (set.http ? 'checked' : '') + '><span></span>允许明文 HTTP Host</label></div><button class="fl-button primary" data-fl-action="configure">保存并应用</button>') +
      card('明细留存', '<div data-fl-detail>' + this.detailPanel() + '</div>' +
        '<p class="fl-help">可导出域名、目标 IP、源端口、目标端口、协议、客户端、证据和原因。核心关闭时不会采集明细。不会上传远程服务。</p>');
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



