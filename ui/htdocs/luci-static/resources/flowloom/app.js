'use strict';

/* FlowLoom management UI. The same renderer is used by LuCI and the offline
 * preview. It deliberately only depends on DOM APIs available in old LuCI. */
var FlowLoomApp = (function () {
  var tabs = [
    ['overview', '概览'], ['services', '服务与设备'], ['unknown', '其他 / 未识别'],
    ['routes', '线路与分流'], ['rules', '规则与诊断'], ['capture', '采集与隐私']
  ];

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function fmtBytes(value) {
    var n = Number(value || 0);
    if (!isFinite(n)) return '—';
    var units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'], i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(n >= 10 ? 0 : 1) : String(Math.round(n))) + ' ' + units[i];
  }
  function fmtAge(sec) {
    if (sec == null || sec < 0) return '未知';
    if (sec < 60) return sec + ' 秒前';
    if (sec < 3600) return Math.floor(sec / 60) + ' 分钟前';
    return Math.floor(sec / 3600) + ' 小时前';
  }
  function number(value) { return Number(value || 0).toLocaleString('zh-CN'); }
  function pill(text, kind) { return '<span class="fl-pill ' + (kind || '') + '">' + esc(text) + '</span>'; }
  function card(title, body, extra) { return '<section class="fl-card ' + (extra || '') + '"><div class="fl-card-title">' + title + '</div>' + body + '</section>'; }
  function metric(label, value, note, cls) {
    return '<div class="fl-metric ' + (cls || '') + '"><div class="fl-metric-label">' + esc(label) + '</div><strong>' + value + '</strong>' + (note ? '<small>' + esc(note) + '</small>' : '') + '</div>';
  }
  function empty(text) { return '<div class="fl-empty">' + esc(text) + '</div>'; }

  function normalize(data) { return data && typeof data === 'object' ? data : {}; }

  function FlowLoomApp(root, api, options) {
    this.root = root;
    this.api = api;
    this.options = options || {};
    this.state = { tab: 'overview', status: {}, records: {}, policy: {}, settings: {}, catalog: {}, loading: true, notice: '' };
    this.timer = null;
    this.bind();
    this.refresh();
  }
  FlowLoomApp.prototype.bind = function () {
    var self = this;
    this.root.addEventListener('click', function (ev) {
      var tab = ev.target.closest && ev.target.closest('[data-fl-tab]');
      if (tab) { self.state.tab = tab.getAttribute('data-fl-tab'); self.render(); return; }
      var action = ev.target.closest && ev.target.closest('[data-fl-action]');
      if (action) { self.action(action.getAttribute('data-fl-action'), action); }
    });
    this.root.addEventListener('change', function (ev) {
      var input = ev.target;
      if (input.matches('[data-fl-config]')) self.saveSettings();
      if (input.matches('[data-fl-route-config]')) self.state.policy.config = input.value;
    });
  };
  FlowLoomApp.prototype.call = function (name, args) {
    var fn = this.api && this.api[name];
    if (typeof fn !== 'function') return Promise.resolve({});
    try { return Promise.resolve(fn.apply(this.api, args || [])); }
    catch (e) { return Promise.reject(e); }
  };
  FlowLoomApp.prototype.refresh = function () {
    var self = this;
    this.state.loading = true;
    this.render();
    return Promise.all([
      this.call('status'), this.call('records'), this.call('policy'), this.call('settings'), this.call('catalog')
    ]).then(function (all) {
      self.state.status = normalize(all[0]); self.state.records = normalize(all[1]); self.state.policy = normalize(all[2]);
      self.state.settings = normalize(all[3]); self.state.catalog = normalize(all[4]); self.state.loading = false; self.render();
      if (!self.timer) self.timer = setInterval(function () { self.refresh(); }, 15000);
    }).catch(function (err) { self.state.loading = false; self.state.notice = '读取失败：' + (err.message || err); self.render(); });
  };
  FlowLoomApp.prototype.action = function (name, el) {
    var self = this;
    if (name === 'refresh') { this.refresh(); return; }
    if (name === 'export') { this.exportRecords(); return; }
    if (name === 'capture-start') { this.call('detail', [604800]).then(function (r) { self.state.notice = r.message || '已开启 7 天明细'; self.refresh(); }); return; }
    if (name === 'capture-stop') { this.call('detail', [0]).then(function (r) { self.state.notice = r.message || '已停止并清空明细'; self.refresh(); }); return; }
    if (name === 'configure') { this.saveSettings(); return; }
    if (name === 'route-plan' || name === 'route-apply') {
      var text = this.root.querySelector('[data-fl-route-config]');
      var config = text ? text.value : (this.state.policy.config || '');
      this.call('route', [name === 'route-plan' ? 'plan' : 'apply', config]).then(function (r) { self.state.notice = r.message || (name === 'route-plan' ? '预览完成' : '已应用'); self.refresh(); });
      return;
    }
    if (name === 'route-stop') { this.call('route', ['stop', '']).then(function (r) { self.state.notice = r.message || '已停止接管'; self.refresh(); }); return; }
    if (name === 'theme') { document.documentElement.classList.toggle('fl-force-dark'); return; }
  };
  FlowLoomApp.prototype.saveSettings = function () {
    var self = this, q = function (s) { var e = self.root.querySelector(s); return e ? e.value : ''; };
    var checked = function (s) { var e = self.root.querySelector(s); return !!(e && e.checked); };
    this.call('configure', [checked('[data-fl-enabled]'), q('[data-fl-interface]') || 'br-lan', q('[data-fl-profile]') || 'small', q('[data-fl-mode]') || 'observe', checked('[data-fl-learning]')]).then(function (r) { self.state.notice = r.message || '设置已保存'; self.refresh(); });
  };
  FlowLoomApp.prototype.exportRecords = function () {
    var rows = (this.state.records && this.state.records.rows) || [];
    var head = ['client', 'dst', 'port', 'proto', 'host', 'id', 'name', 'reason', 'evidence', 'flows', 'up_bytes', 'down_bytes', 'last'];
    var csv = [head.join(',')].concat(rows.map(function (r) { return head.map(function (k) { var v = r[k] == null ? '' : String(r[k]); return '"' + v.replace(/"/g, '""') + '"'; }).join(','); })).join('\r\n');
    var blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'flowloom-unknown.csv'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };
  FlowLoomApp.prototype.render = function () {
    var self = this, s = this.state.status || {}, settings = this.state.settings || {};
    var title = this.options.title || 'FlowLoom';
    var nav = tabs.map(function (t) { return '<button class="fl-tab ' + (self.state.tab === t[0] ? 'active' : '') + '" data-fl-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('');
    var body = this.state.loading ? '<div class="fl-loading">正在读取快照…</div>' : this.renderTab();
    this.root.innerHTML = '<div class="fl-shell"><header class="fl-header"><div><div class="fl-brand"><span class="fl-logo">F</span>' + esc(title) + '</div><div class="fl-subtitle">高性能应用识别与多 WAN 连接级选路</div></div><div class="fl-header-actions">' + (s.online === false ? pill('离线', 'warn') : pill('运行中', 'ok')) + '<button class="fl-icon-button" data-fl-action="theme" aria-label="切换深色模式">☾</button><button class="fl-icon-button" data-fl-action="refresh" aria-label="刷新">↻</button></div></header><nav class="fl-tabs" aria-label="FlowLoom 导航">' + nav + '</nav><main class="fl-main">' + (this.state.notice ? '<div class="fl-notice">' + esc(this.state.notice) + '</div>' : '') + body + '</main><footer class="fl-footer">FlowLoom 0.1 · 本地管理 · 详情默认关闭 · 快照年龄 ' + esc(fmtAge(s.age)) + '</footer></div>';
  };
  FlowLoomApp.prototype.renderTab = function () {
    switch (this.state.tab) {
      case 'services': return this.renderServices();
      case 'unknown': return this.renderUnknown();
      case 'routes': return this.renderRoutes();
      case 'rules': return this.renderRules();
      case 'capture': return this.renderCapture();
      default: return this.renderOverview();
    }
  };
  FlowLoomApp.prototype.renderOverview = function () {
    var s = this.state.status || {}, st = s.stats || {}, set = this.state.settings || {}, r = s.rules || {};
    var health = s.mode === 'offline' ? '离线' : (s.mode === 'count' ? '仅计数' : '观察');
    return '<div class="fl-section-head"><div><h1>概览</h1><p>只从固定快照读取，不扫描整张连接跟踪表。</p></div><div>' + pill(health, s.mode === 'offline' ? 'warn' : 'ok') + '</div></div>' +
      '<div class="fl-grid metrics">' + metric('已观察连接', number(st.flows), '当前快照') + metric('已判定服务', number(st.known), '服务级结果', 'good') + metric('其他 / 未识别', number(st.unknown), '可导出候选', st.unknown ? 'attention' : '') + metric('丢失 / 淘汰', number((st.dropped || 0) + (st.evicted || 0)), '队列与容量') + '</div>' +
      card('运行状态', '<div class="fl-status-grid"><div><span>引擎版本</span><strong>' + esc(s.version || '—') + '</strong></div><div><span>观察接口</span><strong>' + esc(s.interface || '—') + '</strong></div><div><span>资源档位</span><strong>' + esc(s.profile || '—') + '</strong></div><div><span>规则版本</span><strong>' + esc(r.version == null ? '—' : r.version) + ' · ' + number(r.count) + ' 项</strong></div><div><span>明细状态</span><strong>' + (Number(s.detail_left || 0) > 0 ? '已开启 · ' + fmtAge(Number(s.detail_left)) : '未开启') + '</strong></div><div><span>学习</span><strong>' + (set.learning ? '已启用' : '关闭') + '</strong></div></div>') +
      '<div class="fl-grid two">' + card('流量计数', '<div class="fl-bars"><div><span>上行</span><b>' + fmtBytes(st.up_bytes) + '</b></div><div><span>下行</span><b>' + fmtBytes(st.down_bytes) + '</b></div><div><span>报文</span><b>' + number(st.packets) + '</b></div></div>') + card('识别提示', this.renderReasons(s.reasons || [])) + '</div>';
  };
  FlowLoomApp.prototype.renderReasons = function (reasons) { return reasons.length ? '<ul class="fl-list">' + reasons.slice(0, 6).map(function (x) { return '<li><span>' + esc(x.reason || 'unknown') + '</span><b>' + number(x.flows) + '</b></li>'; }).join('') + '</ul>' : empty('当前没有异常原因'); };
  FlowLoomApp.prototype.renderServices = function () {
    var s = this.state.status || {}, services = s.services || [], devices = s.devices || [];
    var rows = services.length ? services.map(function (x) { return '<tr><td><strong>' + esc(x.name || '未命名服务') + '</strong><small>#' + esc(x.id) + '</small></td><td>' + number(x.flows) + '</td><td>' + fmtBytes(x.up_bytes) + '</td><td>' + fmtBytes(x.down_bytes) + '</td></tr>'; }).join('') : '<tr><td colspan="4">' + empty('暂无服务结果') + '</td></tr>';
    var drows = devices.length ? devices.map(function (x) { return '<tr><td><strong>' + esc(x.client || '未知设备') + '</strong></td><td>' + number(x.flows) + '</td><td>' + fmtBytes(x.up_bytes) + '</td><td>' + fmtBytes(x.down_bytes) + '</td></tr>'; }).join('') : '<tr><td colspan="4">' + empty('暂无设备结果') + '</td></tr>';
    return '<div class="fl-section-head"><div><h1>服务与设备</h1><p>服务归属和发起应用分开，界面不会把域名当作客户端程序。</p></div></div>' + card('服务结果', '<div class="fl-table-wrap"><table><thead><tr><th>服务</th><th>连接</th><th>上行</th><th>下行</th></tr></thead><tbody>' + rows + '</tbody></table></div>') + card('设备摘要', '<div class="fl-table-wrap"><table><thead><tr><th>客户端</th><th>连接</th><th>上行</th><th>下行</th></tr></thead><tbody>' + drows + '</tbody></table></div>');
  };
  FlowLoomApp.prototype.renderUnknown = function () {
    var rec = this.state.records || {}, rows = rec.rows || [];
    var html = rows.length ? rows.map(function (x) { return '<tr><td>' + esc(x.client || '—') + '</td><td><strong>' + esc(x.host || x.dst || '—') + '</strong><small>' + esc(x.dst || '') + '</small></td><td>' + esc((x.proto || '').toUpperCase()) + ' / ' + esc(x.port || '') + '</td><td>' + pill(x.reason || 'unknown', x.reason === 'no_rule' ? 'attention' : '') + '</td><td>' + esc(x.evidence || '—') + '</td><td>' + number(x.flows) + '</td></tr>'; }).join('') : '<tr><td colspan="6">' + empty('没有明细。默认不开启逐条记录，请在“采集与隐私”中按时限开启。') + '</td></tr>';
    return '<div class="fl-section-head"><div><h1>其他 / 未识别</h1><p>按域名、目标 IP、端口和原因复核。公共 DNS 会按服务端点归并，源端口只保留在明细。</p></div><button class="fl-button primary" data-fl-action="export">导出 CSV</button></div>' + card('候选记录 <small>最多显示 256 行 · 被覆盖 ' + number(rec.evicted) + ' 行</small>', '<div class="fl-table-wrap"><table><thead><tr><th>客户端</th><th>域名 / 目标</th><th>协议 / 端口</th><th>原因</th><th>证据</th><th>连接</th></tr></thead><tbody>' + rows + '</tbody></table></div>');
  };
  FlowLoomApp.prototype.renderRoutes = function () {
    var p = this.state.policy || {}, state = p.state || {}, lines = state.lines || [];
    var lineRows = lines.length ? lines.map(function (x) { return '<tr><td><strong>WAN ' + esc(x.id) + '</strong><small>' + esc(x.dev) + '</small></td><td>' + pill(x.health || 'unknown', x.health === 'up' ? 'ok' : 'warn') + '</td><td>' + esc(x.connections == null ? '—' : x.connections) + '</td><td>' + fmtBytes(x.tx_bytes) + '</td><td>' + fmtBytes(x.rx_bytes) + '</td></tr>'; }).join('') : '<tr><td colspan="5">' + empty('策略控制器尚未返回线路状态') + '</td></tr>';
    var head = '<div class="fl-section-head"><div><h1>线路与分流</h1><p>先恢复已有连接决定，再为新连接按 metric、weight 和健康状态选线。</p></div><div class="fl-actions"><button class="fl-button" data-fl-action="route-plan">预览</button><button class="fl-button primary" data-fl-action="route-apply">应用</button><button class="fl-button danger" data-fl-action="route-stop">停止接管</button></div></div>';
    var table = '<div class="fl-table-wrap"><table><thead><tr><th>线路</th><th>健康</th><th>新连接</th><th>发送</th><th>接收</th></tr></thead><tbody>' + lineRows + '</tbody></table></div>';
    var sample = '# FlowLoom 策略\nlan br-lan 192.0.2.0/24\nbypass 10.0.0.0/8\nwan 1 telecom wan0 198.51.100.1 198.51.100.2 0.0.0.0/0 10 1\nwan 2 mobile wan1 203.0.113.1 203.0.113.2 0.0.0.0/0 10 1\ngroup dual balanced random 1:10:1 2:10:1\ngroup backup main random 1:10:1 2:20:1\nrule 4 * * tcp 443 dual\ndefault backup';
    var editor = '<p class="fl-help">一行一条规则。示例包含宽范围网页均衡和主备兜底。预览不会写入转发表。</p><textarea class="fl-code" data-fl-route-config spellcheck="false">' + esc(p.config || sample) + '</textarea>';
    return head + card('线路状态', table) + card('策略配置', editor);
  };
  FlowLoomApp.prototype.renderRules = function () {
    var p = this.state.policy || {}, c = this.state.catalog || {}, services = c.services || [];
    return '<div class="fl-section-head"><div><h1>规则与诊断</h1><p>规则在电脑上编译，路由器只读映射。损坏或容量不足会保留旧版。</p></div></div>' + card('当前规则库', '<div class="fl-rule-hero"><div><strong>' + esc((p.state && p.state.rules_version) || '—') + '</strong><span>发行版本</span></div><div><strong>' + number((p.state && p.state.rules_count) || services.length) + '</strong><span>条目</span></div><div><strong>只读</strong><span>加载方式</span></div></div>') + card('服务目录', services.length ? '<div class="fl-chip-list">' + services.map(function (x) { return '<span class="fl-service-chip"><b>' + esc(x.name) + '</b><small>' + esc(x.category || '其他') + ' · #' + esc(x.id) + '</small></span>'; }).join('') + '</div>' : empty('目录为空')); 
  };
  FlowLoomApp.prototype.renderCapture = function () {
    var set = this.state.settings || {}, left = Number((this.state.status || {}).detail_left || 0);
    return '<div class="fl-section-head"><div><h1>采集与隐私</h1><p>默认只保留固定大小统计。明细在本机限时保存，到期或重启即清空。</p></div></div>' + card('当前设置', '<div class="fl-form-grid"><label class="fl-switch"><input type="checkbox" data-fl-enabled ' + (set.enabled ? 'checked' : '') + '><span></span>开启识别观察</label><label>观察接口<input data-fl-interface value="' + esc(set.interface || 'br-lan') + '"></label><label>资源档位<select data-fl-profile><option value="tiny" ' + (set.profile === 'tiny' ? 'selected' : '') + '>tiny · 4 MiB</option><option value="small" ' + (set.profile === 'small' ? 'selected' : '') + '>small · 8 MiB</option><option value="medium" ' + (set.profile === 'medium' ? 'selected' : '') + '>medium · 16 MiB</option><option value="large" ' + (set.profile === 'large' ? 'selected' : '') + '>large · 64 MiB</option></select></label><label>模式<select data-fl-mode><option value="observe" ' + (set.mode === 'observe' ? 'selected' : '') + '>观察</option><option value="count" ' + (set.mode === 'count' ? 'selected' : '') + '>仅计数</option></select></label><label class="fl-switch"><input type="checkbox" data-fl-learning ' + (set.learning ? 'checked' : '') + '><span></span>允许后续连接学习</label></div><button class="fl-button primary" data-fl-action="configure">保存基础设置</button>') + card('明细留存', '<div class="fl-capture"><div class="fl-capture-status">' + (left > 0 ? '<b class="good-text">已开启</b><span>剩余 ' + esc(fmtAge(left)) + '</span>' : '<b>已关闭</b><span>未保存逐条记录</span>') + '</div><div class="fl-actions"><button class="fl-button primary" data-fl-action="capture-start">开启 7 天</button><button class="fl-button" data-fl-action="capture-stop">停止并清空</button></div></div><p class="fl-help">记录包含客户端别名、域名、目标 IP、端口、协议、证据和未知原因。不会上传到远程服务。</p>');
  };

  return { mount: function (root, api, options) { return new FlowLoomApp(root, api, options); }, esc: esc };
}());


