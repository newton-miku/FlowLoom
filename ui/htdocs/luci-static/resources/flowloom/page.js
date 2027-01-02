'use strict';
'require baseclass';
'require view';
'require rpc';
'require flowloom.app as app';

// SPDX-License-Identifier: GPL-2.0-only
function method(name, params) {
  // A rejected ubus call must not look like a successful empty snapshot.
  return rpc.declare({ object: 'flowloom', method: name, params: params || [],
    expect: { '': {} }, reject: true });
}

function luciMethod(name, params) {
  return rpc.declare({ object: 'luci-rpc', method: name, params: params || [],
    expect: { '': {} }, reject: true });
}

// LuCI menu keys can differ from the view module and offline tab names.
var paths = { overview: 'overview', services: 'network', unknown: 'diagnostics',
  rules: 'rules', capture: 'admin', routes: 'routes' };

var api = {
  status: method('status'),
  observerInterfaces: method('interfaces'),
  interfaces: luciMethod('getNetworkDevices'),
  devices: method('devices'),
  catalog: method('catalog'),
  rule_status: method('rule_status'),
  rule_update: method('rule_update', [ 'action' ]),
  rule_upload: method('rule_upload', [ 'session', 'offset', 'size', 'data' ]),
  wan_status: method('wan_status'),
  records: method('records'),
  records_page: method('records_page', [ 'cursor', 'limit', 'scope', 'ids', 'clients', 'query', 'since', 'until' ]),
  history: method('history', [ 'period', 'since', 'until', 'scope', 'ids', 'clients' ]),
  visits: method('visits', [ 'period', 'since', 'until', 'scope', 'ids', 'clients', 'cursor' ]),
  settings: method('settings'),
  policy: method('policy'),
  configure: method('configure', [ 'enabled', 'interface', 'profile', 'mode', 'learning', 'http', 'detail_rows' ]),
  detail: method('detail', [ 'seconds' ]),
  http_diag: method('http_diag', [ 'seconds' ]),
  http_samples: method('http_samples'),
  trace_diag: method('trace_diag', [ 'seconds', 'mode', 'client', 'port' ]),
  trace_samples: method('trace_samples', [ 'epoch', 'before' ]),
  route: method('route', [ 'action', 'config' ])
};

return baseclass.extend({
  create: function (page) {
    return view.extend({
      load: function () { return app.load(); },
      render: function () {
        this.remove();
        var root = this._flowloomRoot = document.createElement('div');
        return app.mount(root, api, {
          page: page,
          canWrite: L.hasViewPermission() === true,
          url: function (target) { return L.url('admin', 'flowloom', paths[target]); }
        });
      },
      handleSave: null,
      handleSaveApply: null,
      handleReset: null,
      remove: function () {
        var root = this._flowloomRoot;
        if (root && root._flowloom) root._flowloom.destroy();
        this._flowloomRoot = null;
      }
    });
  }
});
