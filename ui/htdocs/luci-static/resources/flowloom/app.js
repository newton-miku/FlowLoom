'use strict';
'require baseclass';

// SPDX-License-Identifier: GPL-2.0-only
// LuCI modules are constructors. The renderer is also used as a local file
// without LuCI, so load its ordinary scripts as local resources.
var pending;

// MWRT's Aurora menu keeps the resolved LuCI tree in sessionStorage.  After
// upgrading the FlowLoom menu file, an existing browser session can therefore
// keep the pre-upgrade alias names (dashboard/services/unknown/capture).  The
// host theme exposes a safe rerender hook.  Refresh it when available, while
// leaving stock LuCI themes and a temporarily unavailable menu untouched.
function refreshHostMenu() {
  if (typeof window === 'undefined' || !window.mwrtMenu ||
      typeof window.mwrtMenu.rerender !== 'function')
    return Promise.resolve();

  try {
    var result = window.mwrtMenu.rerender();
    return result && typeof result.then === 'function' ?
      result.catch(function () {}) : Promise.resolve();
  } catch (error) {
    return Promise.resolve();
  }
}

function resource(name) {
  var style = name.endsWith('.css');
  return new Promise(function (resolve, reject) {
    var element = document.createElement(style ? 'link' : 'script');
    var url = L.resource('flowloom/' + name);
    // LuCI's firmware version can stay unchanged across package upgrades.
    url += '?v=' + encodeURIComponent(L.env.resource_version || '') + '&flowloom=19';
    if (style) {
      element.rel = 'stylesheet';
      element.href = url;
    } else {
      element.src = url;
    }
    element.onload = function () { resolve(); };
    element.onerror = function () {
      element.remove();
      reject(new Error('无法加载 FlowLoom 资源 ' + name));
    };
    document.head.appendChild(element);
  });
}

return baseclass.extend({
  load: function () {
    if (!pending) {
      pending = Promise.all([
        resource('style.css'),
        resource('model.js').then(function () {
          return Promise.all([resource('icons.js'), resource('identity.js')]);
        })
          .then(function () { return resource('render.js'); })
      ]).then(function () {
        return refreshHostMenu();
      }).catch(function (error) {
        pending = null;
        throw error;
      });
    }
    return pending;
  },
  mount: function (root, api, options) {
    options = options || {};
    options.resource = function (path) { return L.resource(path); };
    options.iconOptions = { resource: options.resource, firmware: false, files: options.iconFiles || {} };
    return window.FlowLoomUI.mount(root, api, options);
  }
});
