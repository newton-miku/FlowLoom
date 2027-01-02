'use strict';
'require view';
'require rpc';
'require flowloom.app as app';

// SPDX-License-Identifier: GPL-2.0-only
// Compatibility view for bookmarks from the single-page preview. The native
// menu uses the page-specific views next to this file.
function method(name, params) {
  return rpc.declare({ object: 'flowloom', method: name, params: params || [],
    expect: { '': {} }, reject: true });
}

function luciMethod(name, params) {
  return rpc.declare({ object: 'luci-rpc', method: name, params: params || [],
    expect: { '': {} }, reject: true });
}

var api = {
  status: method('status'), observerInterfaces: method('interfaces'), interfaces: luciMethod('getNetworkDevices'),
  devices: method('devices'), catalog: method('catalog'), records: method('records'),
  rule_status: method('rule_status'), rule_update: method('rule_update', [ 'action' ]),
  rule_upload: method('rule_upload', [ 'session', 'offset', 'size', 'data' ]),
  wan_status: method('wan_status'),
  records_page: method('records_page', [ 'cursor', 'limit', 'scope', 'ids', 'clients', 'query', 'since', 'until' ]),
  history: method('history', [ 'period', 'since', 'until', 'scope', 'ids', 'clients' ]),
  visits: method('visits', [ 'period', 'since', 'until', 'scope', 'ids', 'clients', 'cursor' ]),
  settings: method('settings'), policy: method('policy'),
  configure: method('configure', [ 'enabled', 'interface', 'profile', 'mode', 'learning', 'http', 'detail_rows' ]),
  detail: method('detail', [ 'seconds' ]),
  http_diag: method('http_diag', [ 'seconds' ]), http_samples: method('http_samples'),
  trace_diag: method('trace_diag', [ 'seconds', 'mode', 'client', 'port' ]),
  trace_samples: method('trace_samples', [ 'epoch', 'before' ]),
  route: method('route', [ 'action', 'config' ])
};

return view.extend({
  load: function () { return app.load(); },
  render: function () {
    var root = document.createElement('div');
    app.mount(root, api, { canWrite: L.hasViewPermission() === true });
    this._flowloomRoot = root;
    return root;
  },
  handleSave: null, handleSaveApply: null, handleReset: null,
  remove: function () {
    if (this._flowloomRoot && this._flowloomRoot._flowloom)
      this._flowloomRoot._flowloom.destroy();
  }
});
