'use strict';

require view;
require rpc;

var api = {
  status: rpc.declare({ object: 'flowloom', method: 'status', expect: { '': {} } }),
  records: rpc.declare({ object: 'flowloom', method: 'records', expect: { '': {} } }),
  policy: rpc.declare({ object: 'flowloom', method: 'policy', expect: { '': {} } }),
  settings: rpc.declare({ object: 'flowloom', method: 'settings', expect: { '': {} } }),
  catalog: rpc.declare({ object: 'flowloom', method: 'catalog', expect: { '': {} } }),
  configure: rpc.declare({ object: 'flowloom', method: 'configure', params: [ 'enabled', 'interface', 'profile', 'mode', 'learning' ], expect: { '': {} } }),
  detail: rpc.declare({ object: 'flowloom', method: 'detail', params: [ 'seconds' ], expect: { '': {} } }),
  route: rpc.declare({ object: 'flowloom', method: 'route', params: [ 'action', 'config' ], expect: { '': {} } })
};

return view.extend({
  load: function () {
    return Promise.all([L.require('view.flowloom.app'), L.require('view.flowloom.style')]);
  },
  render: function (loaded) {
    var root = E('flowloom-root');
    if (!root) {
      root = E('view');
      root.id = 'flowloom-root';
    }
    return loaded[0].mount(root, api, { title: 'FlowLoom' });
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
