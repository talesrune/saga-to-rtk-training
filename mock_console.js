(function () {
  if (window.__mockResp) return console.log('[mock] response patch already installed');
  window.__mockResp = true;
  if (!window.__mockRules) window.__mockRules = {};
  var rules = window.__mockRules;
  var enabled = true;
  var rule = function (url) {
    if (!enabled) return null;
    url = String(url ? url : '').toLowerCase();
    if (!url) return null;
    var keys = Object.keys(rules);
    for (var i = 0; i < keys.length; i++) {
      if (url.indexOf(keys[i].toLowerCase()) !== -1) return rules[keys[i]];
    }
    return null;
  };
  window.mock = function (match, body, status) {
    rules[match] = { body: body, status: status ? status : 200 };
    return 'mocked ' + match + ' -> ' + rules[match].status;
  };
  window.unmock = function (match) {
    if (match) delete rules[match];
    else Object.keys(rules).forEach(function (k) { delete rules[k]; });
    return 'rules left: ' + Object.keys(rules).length;
  };
  window.mocks = function () { return (enabled ? 'ON ' : 'OFF ') + JSON.stringify(rules); };
  window.togglemock = function (on) {
    enabled = on === true ? true : (on === false ? false : !enabled);
    return 'mocking ' + (enabled ? 'ON' : 'OFF') + ' (' + Object.keys(rules).length + ' rules)';
  };

  var seen = new WeakSet();
  var logHit = function (obj, url, r) {
    if (r && !seen.has(obj)) { seen.add(obj); console.log('[mock] hit ' + url + ' -> ' + r.status); }
    return r;
  };

  var RP = Response.prototype;
  var g = function (name) { return Object.getOwnPropertyDescriptor(RP, name).get; };
  var gUrl = g('url'), gStatus = g('status'), gOk = g('ok'), gText2 = g('statusText');
  var oJson = RP.json, oText = RP.text;
  var fr = function (res) { var u = gUrl.call(res); return logHit(res, u, rule(u)); };
  Object.defineProperty(RP, 'status', { configurable: true, get: function () { var r = fr(this); return r ? r.status : gStatus.call(this); } });
  Object.defineProperty(RP, 'ok', { configurable: true, get: function () { var r = fr(this); return r ? (r.status >= 200 && r.status < 300) : gOk.call(this); } });
  Object.defineProperty(RP, 'statusText', { configurable: true, get: function () { var r = fr(this); return r ? (r.status < 400 ? 'OK' : 'Error') : gText2.call(this); } });
  RP.json = function () { var r = fr(this); return r ? Promise.resolve(JSON.parse(JSON.stringify(r.body))) : oJson.apply(this, arguments); };
  RP.text = function () { var r = fr(this); return r ? Promise.resolve(JSON.stringify(r.body)) : oText.apply(this, arguments); };

  var X = window.XMLHttpRequest ? window.XMLHttpRequest.prototype : null;
  var dx = X ? Object.getOwnPropertyDescriptor(X, 'status') : null;
  if (dx && dx.get) {
    var gx = {};
    ['status', 'statusText', 'responseText', 'response', 'responseURL', 'readyState', 'responseType'].forEach(function (n) {
      gx[n] = Object.getOwnPropertyDescriptor(X, n).get;
    });
    var xr = function (xhr) {
      if (gx.readyState.call(xhr) !== 4) return null;
      var u = gx.responseURL.call(xhr);
      return logHit(xhr, u, rule(u));
    };
    var def = function (name, val) {
      Object.defineProperty(X, name, { configurable: true, get: function () { var r = xr(this); return r ? val(r, this) : gx[name].call(this); } });
    };
    def('status', function (r) { return r.status; });
    def('statusText', function (r) { return r.status < 400 ? 'OK' : 'Error'; });
    def('responseText', function (r) { return JSON.stringify(r.body); });
    def('response', function (r, xhr) { return gx.responseType.call(xhr) === 'json' ? JSON.parse(JSON.stringify(r.body)) : JSON.stringify(r.body); });
    console.log('[mock] response patch ready (fetch + xhr)');
  } else {
    console.log('[mock] response patch ready (fetch only)');
  }
})()