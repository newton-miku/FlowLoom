'use strict';
var s = document.createElement('link');
s.rel = 'stylesheet';
s.href = L.resource('flowloom/style.css');
document.head.appendChild(s);
return { ready: true };
