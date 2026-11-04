// AA Tap: logs decoded Adobe Analytics (AppMeasurement /b/ss/) and Web SDK (Edge interact/collect)
// hits to the console, Omnibug-style.
//
// Best use (catches every hit, including the first page view):
//   Mac Safari > Develop > [your iPhone] > [page or web view] > Web Inspector
//   > Sources tab > "+" > Inspector Bootstrap Script > paste this > reload the page (Cmd+R in Web Inspector).
//   The bootstrap script runs before any page script, on every load, while Web Inspector is open.
// Quick use: paste into the Console (or save as a Console Snippet). It catches hits from then on.
//
// All hits are also kept in window.__aaHits for later inspection.
(() => {
  if (window.__aaTap) return;
  window.__aaTap = true;
  window.__aaHits = [];

  // Keep the browser's own console methods. Many sites wrap console (loggers, error monitoring),
  // which breaks %c styling, misattributes the source line, and may forward these logs to the site's logging.
  const C = {};
  for (const m of ['log', 'table', 'groupCollapsed', 'groupEnd']) C[m] = console[m].bind(console);

  // Console filter tag: type "AATAP" in the Console filter box to show only these logs
  // ("AATAP-AA" for AppMeasurement hits only, "AATAP-WEBSDK" for Web SDK hits only).
  const TAG = 'AATAP';

  // Extra variables to show on the summary line, keyed by link name (pev2) of s.tl hits.
  // Use AppMeasurement param names: v67 = eVar67, c10 = prop10, etc.
  const SUMMARY_EXTRAS = { 'button-click': ['v67'] };

  const AA_RE = /\/b\/ss\//;
  const EDGE_RE = /\/ee\/(?:[\w-]+\/)?v\d+\/(?:interact|collect)/;
  const STYLE_AA = 'background:#d4145a;color:#fff;padding:1px 5px;border-radius:3px';
  const STYLE_EDGE = 'background:#1473e6;color:#fff;padding:1px 5px;border-radius:3px';

  const NAMES = {
    pageName: 'pageName', g: 'pageURL', r: 'referrer', ch: 'channel', v0: 'campaign',
    events: 'events', products: 'products', purchaseID: 'purchaseID', server: 'server',
    pe: 'linkType', pev1: 'linkURL', pev2: 'linkName', mid: 'ECID (mid)', vid: 'visitorID',
    aid: 'analyticsVisitorID', cc: 'currencyCode', t: 'timestamp',
  };
  const friendly = (k) => {
    if (NAMES[k]) return NAMES[k];
    let m;
    if ((m = /^v(\d+)$/.exec(k))) return 'eVar' + m[1];
    if ((m = /^c(\d+)$/.exec(k))) return 'prop' + m[1];
    if ((m = /^h(\d+)$/.exec(k))) return 'hier' + m[1];
    if ((m = /^l(\d+)$/.exec(k))) return 'list' + m[1];
    return null;
  };

  // Flattens AppMeasurement params, expanding context data (c.&a.&key=val&.a&.c) into dotted names.
  function parseAA(qs) {
    const rows = {};
    const stack = [];
    for (const [k, v] of new URLSearchParams(qs)) {
      if (v === '' && k.length > 1 && k.endsWith('.') && !k.startsWith('.')) { stack.push(k.slice(0, -1)); continue; }
      if (v === '' && k.length > 1 && k.startsWith('.')) { stack.pop(); continue; }
      let label;
      if (stack.length) {
        const path = stack[0] === 'c' ? stack.slice(1) : stack;
        label = 'contextData: ' + [...path, k].join('.');
      } else {
        const f = friendly(k);
        label = f && f !== k ? `${f} (${k})` : k;
      }
      rows[label] = v;
    }
    return rows;
  }

  function logAA(url, body) {
    const u = new URL(url, location.href);
    const rsid = (u.pathname.split('/b/ss/')[1] || '').split('/')[0];
    let qs = u.search.slice(1);
    if (typeof body === 'string' && body) qs += (qs ? '&' : '') + body;
    const sp = new URLSearchParams(qs);
    const type = sp.get('pe')
      ? `s.tl ${sp.get('pe')} "${sp.get('pev2') || ''}"`
      : `s.t "${sp.get('pageName') || ''}"`;
    const ev = sp.get('events') ? ` events=${sp.get('events')}` : '';
    const extra = (SUMMARY_EXTRAS[sp.get('pev2')] || [])
      .map((k) => ` ${friendly(k) || k}=${sp.has(k) ? sp.get(k) : '(not set)'}`).join('');
    const rows = parseAA(qs);
    window.__aaHits.push({ kind: 'AA', rsid, type, params: rows, url });
    C.groupCollapsed(`%c${TAG}-AA%c ${rsid} · ${type}${ev}${extra}`, STYLE_AA, '');
    C.table(rows);
    C.log(`${TAG} raw:`, url, body || '');
    C.groupEnd();
  }

  function logEdge(url, body) {
    let data = null;
    try { data = typeof body === 'string' ? JSON.parse(body) : null; } catch (e) {}
    const events = (data && data.events) || [];
    const types = events.map((e) => (e.xdm && e.xdm.eventType) || '?').join(', ');
    const endpoint = new URL(url, location.href).pathname.split('/').pop();
    window.__aaHits.push({ kind: 'WebSDK', endpoint, types, payload: data || body, url });
    C.groupCollapsed(`%c${TAG}-WEBSDK%c ${endpoint} · ${types || '(no events)'}`, STYLE_EDGE, '');
    events.forEach((e, i) => {
      const aa = e.data && e.data.__adobe && e.data.__adobe.analytics;
      if (aa) { C.log(`${TAG} event[${i}] data.__adobe.analytics:`); C.table(aa); }
      const xa = e.xdm && e.xdm._experience && e.xdm._experience.analytics;
      if (xa) C.log(`${TAG} event[${i}] xdm._experience.analytics:`, xa);
      C.log(`${TAG} event[${i}] xdm:`, e.xdm);
    });
    C.log(`${TAG} raw:`, url, data || body || '');
    C.groupEnd();
  }

  function withBody(body, cb) {
    if (body == null || typeof body === 'string') return cb(body);
    if (body instanceof URLSearchParams) return cb(body.toString());
    if (typeof Request !== 'undefined' && body instanceof Request) return body.clone().text().then(cb, () => cb());
    if (typeof Blob !== 'undefined' && body instanceof Blob) return body.text().then(cb, () => cb());
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return cb(new TextDecoder().decode(body));
    cb(); // FormData etc.: URL params only
  }

  function capture(url, body) {
    try {
      url = String(url || '');
      const isAA = AA_RE.test(url);
      if (!isAA && !EDGE_RE.test(url)) return;
      withBody(body, (b) => { try { (isAA ? logAA : logEdge)(url, b); } catch (e) {} });
    } catch (e) {}
  }

  // <img>/new Image() beacons (AppMeasurement default)
  const srcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (srcDesc && srcDesc.set) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...srcDesc,
      set(v) { capture(v); return srcDesc.set.call(this, v); },
    });
  }

  // navigator.sendBeacon (s.useBeacon, Web SDK on page unload)
  const sb = Navigator.prototype.sendBeacon;
  if (sb) {
    Navigator.prototype.sendBeacon = function (url, data) { capture(url, data); return sb.apply(this, arguments); };
  }

  // fetch (Web SDK)
  const f = window.fetch;
  if (f) {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      const body = init && init.body !== undefined ? init.body
        : (typeof Request !== 'undefined' && input instanceof Request ? input : undefined);
      capture(url, body);
      return f.apply(this, arguments);
    };
  }

  // XMLHttpRequest (AppMeasurement POST for long hits)
  const xo = XMLHttpRequest.prototype.open;
  const xs = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) { this.__aaUrl = url; return xo.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (body) { if (this.__aaUrl) capture(this.__aaUrl, body); return xs.apply(this, arguments); };

  C.log(`%c${TAG}%c active: Adobe Analytics and Web SDK hits will be logged here. Filter the Console by "${TAG}".`, STYLE_AA, '');
})();
