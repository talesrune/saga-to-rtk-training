/* Element Inspector: paste into the DevTools Console, then click or tap elements to log their properties and
 * styles. Commands: __elInspector.toggle() pause/resume · .stop() quit (or Esc) · .pick($0) log any element ·
 * copy(__elInspector.json()) copies the last pick ($picked). For iframes, switch the console context first. */
(() => {
'use strict';
const OPTIONS = {
  once: false,            // stop after the first pick
  blockPageActions: true, // stop links/buttons/page handlers while inspecting
  hoverHighlight: true,   // outline the element under the mouse
  diffDefaults: true,     // list styles that differ from browser defaults
  matchedRules: true,     // list matching CSS rules (same-origin sheets)
  fullComputed: false,    // also print all ~400 computed properties
  tapSlop: 10,            // px a pointer may move and still be a click/tap
  longPressMs: 600,       // ignore touches held longer than this
  ignore: '#__vconsole',  // tool UIs to leave alone (vConsole); comma-separate more
};
if (window.__elInspector) window.__elInspector.stop(); // re-running replaces the old instance
// getEventListeners only exists while console code runs
const getListeners = typeof getEventListeners === 'function' ? getEventListeners : null;
const BADGE = 'background:#1f2937;color:#fff;padding:2px 6px;border-radius:3px;font-weight:600';
const MUTED = 'color:#6b7280';
const words = (s) => s.split(' ');
const fmt = (n) => Math.round(n * 100) / 100;
const count = (o) => (o ? Object.keys(o).length : 0);
const important = (s) => s.split(';').map((d) => d + '!important').join(';');
const val = (cs, p) => cs.getPropertyValue(p);
const parentOf = (n) => n.parentElement || (n.parentNode instanceof ShadowRoot ? n.parentNode.host : null);
function describe(el) {
  const cls = (el.getAttribute('class') || '').trim();
  const s = el.localName + (el.id ? '#' + el.id : '') + (cls ? '.' + cls.split(/\s+/).join('.') : '');
  return s.length > 80 ? s.slice(0, 79) + '…' : s;
}

// ---- Overlay: shadow DOM + inline styles resist page CSS/CSP/Trusted Types
const mk = () => document.createElement('div');
const host = mk(), box = mk(), label = mk();
host.setAttribute('data-el-inspector', '');
host.style.cssText = important('all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;' +
  'display:block');
box.style.cssText = 'position:fixed;box-sizing:border-box;pointer-events:none;display:none;outline-offset:-1px';
label.style.cssText = 'position:fixed;pointer-events:none;display:none;max-width:90vw;overflow:hidden;' +
  'text-overflow:ellipsis;white-space:nowrap;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;' +
  'color:#fff;background:#1f2937;padding:1px 6px;border-radius:3px';
host.attachShadow({ mode: 'open' }).append(box, label);
document.documentElement.append(host);
try { host.setAttribute('popover', 'manual'); host.showPopover(); } catch { /* no top layer */ }
let shown = {};
function highlight(el, selected = false) {
  shown = { el, selected };
  if (!el?.isConnected) { box.style.display = label.style.display = 'none'; return; }
  const r = el.getBoundingClientRect(), c = selected ? '52,168,83' : '66,133,244';
  Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px',
    height: r.height + 'px', background: `rgba(${c},.22)`, outline: `2px solid rgb(${c})` });
  label.textContent = `${selected ? '✓ ' : ''}${describe(el)}  ${fmt(r.width)} × ${fmt(r.height)}`;
  label.style.display = 'block';
  const lh = label.offsetHeight;
  label.style.top = (r.top - lh - 4 >= 0 ? r.top - lh - 4 : Math.min(r.bottom + 4, innerHeight - lh)) + 'px';
  label.style.left = Math.max(4, Math.min(r.left, innerWidth - label.offsetWidth - 4)) + 'px';
}

// ---- Pointer: a pick is a press that barely moved and isn't a long touch
let down = null, hovered = null, lastPicked = null, raf = 0, paused = false, stopped = false, active = true;
// While toggled off, or inside an ignored UI, events pass through untouched.
const ignored = (e) => !active || (!!OPTIONS.ignore && e.composedPath().some((n) => n.matches?.(OPTIONS.ignore)));
function swallow(e) {
  if (!OPTIONS.blockPageActions || e.button > 0 || ignored(e)) return; // keep right/middle clicks
  e.stopImmediatePropagation();
  if (e.cancelable && /^(mouse|click|dbl)/.test(e.type)) e.preventDefault(); // no focus/selection/navigation
}
function pointAt(e) {
  let el = document.elementFromPoint(e.clientX, e.clientY), inner; // then into open shadow roots
  while (el?.shadowRoot && (inner = el.shadowRoot.elementFromPoint(e.clientX, e.clientY)) && inner !== el) el = inner;
  const t = el || e.composedPath?.()[0];
  return t instanceof Element ? t : null;
}
function onDown(e) {
  if (!e.isPrimary || e.button || ignored(e)) return;
  swallow(e); if (paused) return;
  down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, touch: e.pointerType === 'touch' };
  if (down.touch) highlight(pointAt(e)); // touch has no hover: preview on press
}
function onUp(e) {
  const d = down;
  if (d?.id !== e.pointerId) return;
  down = null; swallow(e);
  if (paused || Math.hypot(e.clientX - d.x, e.clientY - d.y) > OPTIONS.tapSlop) return; // drag
  if (d.touch && e.timeStamp - d.t > OPTIONS.longPressMs) return; // long-press
  const el = pointAt(e);
  if (el) select(el);
}
function onMove(e) {
  if (!OPTIONS.hoverHighlight || paused || down || e.pointerType === 'touch' || ignored(e)) return;
  const pt = { clientX: e.clientX, clientY: e.clientY };
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    const el = pointAt(pt);
    if (el && el !== hovered) highlight(hovered = el, el === lastPicked);
  });
}

// ---- Collecting
function cssPath(el) {
  const parts = [];
  for (let n = el; n?.nodeType === 1; n = n.parentElement) {
    const id = n.id && '#' + CSS.escape(n.id);
    if (id && n.getRootNode().querySelectorAll(id).length === 1) { parts.unshift(id); break; }
    const same = [...(n.parentNode?.children || [])].filter((c) => c.localName === n.localName);
    parts.unshift(n.localName + (same.length > 1 ? `:nth-of-type(${same.indexOf(n) + 1})` : ''));
  }
  const root = el.getRootNode(), sel = parts.join(' > ');
  return root instanceof ShadowRoot ? `${cssPath(root.host)} >>> ${sel}` : sel; // >>> = shadow boundary
}
const DOM_PROPS = words('type name value checked selected selectedIndex disabled readOnly required placeholder ' +
  'href src currentSrc alt naturalWidth naturalHeight title tabIndex hidden inert open isContentEditable');
const FORM_FLAGS = words('checked disabled readOnly required');
function domProps(el) {
  const out = {};
  for (const p of DOM_PROPS) {
    let v; try { v = p in el ? el[p] : null; } catch { continue; }
    if (v == null || v === '' || typeof v === 'object' || typeof v === 'function' || Number.isNaN(v)) continue;
    if (v !== false || ('form' in el && FORM_FLAGS.includes(p))) out[p] = v;
  }
  if (el.checkVisibility) out.visible = el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  return out;
}
function boxModel(el, cs, r) {
  const side = (pre, suf = '') => Object.fromEntries(words('top right bottom left').map((s) => {
    const v = val(cs, `${pre}-${s}${suf}`);
    return [s, v.endsWith('px') ? fmt(parseFloat(v)) : v];
  }));
  const margin = side('margin'), border = side('border', '-width'), padding = side('padding');
  const inset = (a, b) => [border[a], border[b], padding[a], padding[b]].reduce((t, v) => t + (+v || 0), 0);
  return {
    rect: { x: fmt(r.left), y: fmt(r.top), width: fmt(r.width), height: fmt(r.height) },
    page: { x: fmt(r.left + scrollX), y: fmt(r.top + scrollY) },
    content: { width: fmt(Math.max(0, r.width - inset('left', 'right'))),
      height: fmt(Math.max(0, r.height - inset('top', 'bottom'))) },
    margin, border, padding, boxSizing: cs.boxSizing,
    scroll: { width: el.scrollWidth, height: el.scrollHeight, top: fmt(el.scrollTop), left: fmt(el.scrollLeft) },
  };
}
const KEY_STYLES = words('display position top right bottom left z-index box-sizing width height min-width ' +
  'max-width min-height max-height overflow-x overflow-y border-top border-right border-bottom border-left ' +
  'border-radius outline color background-color background-image opacity visibility box-shadow font-family ' +
  'font-size font-weight font-style line-height letter-spacing text-align text-transform text-decoration-line ' +
  'white-space transform filter transition animation-name cursor pointer-events');
function keyStyles(el, cs) {
  const par = parentOf(el), pd = par ? getComputedStyle(par).display : '', props = [...KEY_STYLES], out = {};
  const more = (on, list) => on && props.push(...words(list));
  more(cs.display.includes('flex'), 'flex-direction flex-wrap justify-content align-items align-content gap');
  more(cs.display.includes('grid'), 'grid-template-columns grid-template-rows grid-auto-flow justify-items gap');
  more(pd.includes('flex'), 'flex-grow flex-shrink flex-basis align-self order');
  more(pd.includes('grid'), 'grid-column grid-row justify-self align-self');
  for (const p of new Set(props)) {
    if (cs.position === 'static' && /^(top|right|bottom|left)$/.test(p)) continue;
    const v = val(cs, p);
    if (v) out[p] = v;
  }
  return out;
}
let baseFrame = null;
const baseCache = new Map();
function baselineStyle(el) { // defaults: same tag in a blank iframe
  if (!baseFrame) {
    baseFrame = Object.assign(document.createElement('iframe'), { tabIndex: -1 });
    baseFrame.style.cssText = important('position:fixed;left:-9999px;top:0;width:300px;height:150px;' +
      'visibility:hidden;pointer-events:none;border:0');
    baseFrame.setAttribute('aria-hidden', 'true');
    document.documentElement.append(baseFrame);
  }
  const doc = baseFrame.contentDocument, tag = el.localName, key = `${el.namespaceURI}|${tag}`;
  let b = baseCache.get(key);
  if (!b?.isConnected || b.ownerDocument !== doc) {
    b = tag === 'html' ? doc.documentElement : tag === 'body' ? doc.body
      : doc.body.appendChild(doc.createElementNS(el.namespaceURI, tag));
    baseCache.set(key, b);
  }
  return baseFrame.contentWindow.getComputedStyle(b);
}
// Size-dependent props always differ; key styles and box model show them.
const SIZE_DEPENDENT = /^(width|height|inline-size|block-size|transform-origin|perspective-origin)$/;
function diffFromDefaults(el, cs) {
  let base; try { base = baselineStyle(el); } catch { return null; }
  const props = Array.from(cs).sort().filter((p) => !SIZE_DEPENDENT.test(p) && val(cs, p) !== val(base, p));
  return Object.fromEntries(props.map((p) => [p, val(cs, p)]));
}
function splitList(sel) { // "a, b:is(c, d)" → ["a", "b:is(c, d)"]
  const parts = [];
  let depth = 0, cur = '';
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '\\') { cur += c + (sel[++i] ?? ''); continue; }
    if (c === ',' && !depth) { parts.push(cur.trim()); cur = ''; continue; }
    depth += '(['.includes(c) - ')]'.includes(c);
    cur += c;
  }
  return cur.trim() ? [...parts, cur.trim()] : parts;
}
const tryMatch = (el, s) => { try { return el.matches(s); } catch { return null; } };
// One bad part (e.g. ::before) voids a selector list, so test parts singly.
const matches = (el, sel) => tryMatch(el, sel) ?? splitList(sel).some((s) => tryMatch(el, s));
const nest = (sel, parent) => splitList(sel) // CSS nesting: & = parent
  .map((s) => (s.includes('&') ? s.replace(/&/g, `:is(${parent})`) : `:is(${parent}) ${s}`)).join(', ');
const ruleIs = (rule, name) => typeof window[name] === 'function' && rule instanceof window[name];
function matchedRules(el) {
  const root = el.getRootNode(), styleEls = [...(root.querySelectorAll?.('style') || [])];
  const rules = [], unreadable = [], customNames = new Set();
  const add = (selector, style, source, conds) => {
    rules.push({ selector, declarations: style.cssText, source, at: conds.join(' › ') });
    for (const p of Array.from(style)) if (p.startsWith('--')) customNames.add(p);
  };
  const visit = (list, src, conds, parent) => {
    for (const rule of list) {
      const sub = (cond) => visit(rule.cssRules, src, [...conds, cond], parent), media = rule.media?.mediaText;
      if (rule instanceof CSSStyleRule) {
        const sel = parent ? nest(rule.selectorText, parent) : rule.selectorText;
        if (matches(el, sel)) add(sel, rule.style, src, conds);
        if (rule.cssRules?.length) visit(rule.cssRules, src, conds, sel);
      } else if (ruleIs(rule, 'CSSNestedDeclarations')) {
        if (parent && matches(el, parent)) add(parent, rule.style, src, conds);
      } else if (rule instanceof CSSMediaRule) {
        if (matchMedia(media).matches) sub('@media ' + media);
      } else if (rule instanceof CSSSupportsRule) {
        if (CSS.supports(rule.conditionText)) sub('@supports ' + rule.conditionText);
      } else if (rule instanceof CSSImportRule) {
        const s = rule.styleSheet;
        if (s && (!media || matchMedia(media).matches)) read(s, s.href || rule.href, conds);
      } else if (ruleIs(rule, 'CSSLayerBlockRule')) sub('@layer ' + (rule.name || '(anonymous)'));
      else if (ruleIs(rule, 'CSSContainerRule')) sub(`@container ${rule.conditionText} (not evaluated)`);
    }
  };
  const read = (sheet, src, conds = []) => {
    let list; try { list = sheet.cssRules; } catch { unreadable.push(src); return; } // cross-origin
    if (list) visit(list, src, conds, null);
  };
  for (const sheet of [...(root.styleSheets || []), ...(root.adoptedStyleSheets || [])]) {
    if (sheet.disabled || (sheet.media?.mediaText && !matchMedia(sheet.media.mediaText).matches)) continue;
    const n = sheet.ownerNode;
    read(sheet, sheet.href || (n ? `<${n.localName}> #${styleEls.indexOf(n) + 1}` : 'constructed sheet'));
  }
  return { rules, unreadable, customNames };
}
function pseudoElements(el) {
  const out = {};
  for (const p of ['::before', '::after']) {
    const s = getComputedStyle(el, p), content = s.content;
    if (content && !/^(none|normal)$/.test(content)) out[p] = { content, display: s.display, position: s.position,
      width: s.width, height: s.height, color: s.color, background: s.backgroundColor };
  }
  return out;
}
function collect(el) {
  const cs = getComputedStyle(el), m = OPTIONS.matchedRules ? matchedRules(el) : null;
  const customNames = m ? m.customNames : new Set(), ancestors = [];
  for (const p of Array.from(el.style || [])) if (p.startsWith('--')) customNames.add(p);
  for (let n = el; n; n = parentOf(n)) ancestors.unshift(describe(n));
  const text = (el.textContent || '').slice(0, 2000).replace(/\s+/g, ' ').trim();
  let eventListeners = null;
  try { eventListeners = getListeners?.(el) ?? null; } catch { /* unavailable */ }
  return {
    element: el, selector: cssPath(el), text: text.length > 200 ? text.slice(0, 200) + '…' : text,
    attributes: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
    properties: domProps(el), box: boxModel(el, cs, el.getBoundingClientRect()),
    styles: {
      inline: el.style?.cssText || '', key: keyStyles(el, cs),
      nonDefault: OPTIONS.diffDefaults ? diffFromDefaults(el, cs) : null,
      matchedRules: m?.rules, unreadableSheets: m?.unreadable,
      customProperties: Object.fromEntries([...customNames].sort().map((n) => [n, val(cs, n).trim()])),
      pseudo: pseudoElements(el),
      computed: Object.fromEntries(Array.from(cs).map((p) => [p, val(cs, p)])),
    },
    eventListeners, ownKeys: Object.keys(el), ancestors,
  };
}

// ---- Printing: show() prints a group (default: a table), skipped if data is empty
const log = console.log.bind(console), table = console.table.bind(console);
function show(title, data, open = false, body = () => table(data)) {
  if (!count(data)) return;
  (open ? console.group : console.groupCollapsed).call(console, title);
  try { body(); } finally { console.groupEnd(); }
}
function print(info) {
  const { element: el, box: b, styles: s } = info, rules = s.matchedRules, bad = s.unreadableSheets || [];
  console.group(`%c${describe(el)}%c  ${b.rect.width} × ${b.rect.height} at (${b.rect.x}, ${b.rect.y})`, BADGE, MUTED);
  log('element ', el);
  log('selector', info.selector);
  if (info.text) log('text    ', info.text);
  show('Attributes', info.attributes, true);
  show('DOM properties', info.properties);
  show('Box model (px)', b, true, () => {
    table({ margin: b.margin, border: b.border, padding: b.padding });
    log('border box', b.rect, ' content', b.content, ' box-sizing:', b.boxSizing);
    log('page offset', b.page, ' scroll', b.scroll);
  });
  show('Styles', s, true, () => {
    if (s.inline) log('inline style:', s.inline);
    show('Key computed styles', s.key, true);
    show(`Differs from browser default (${count(s.nonDefault)})`, s.nonDefault);
    show(`Matched CSS rules (${rules?.length}), in stylesheet order`, rules && [...rules, ...bad], false, () => {
      if (rules.length) table(rules);
      if (bad.length) log(`%c${bad.length} cross-origin sheet(s) unreadable; see Elements › Styles:`, MUTED, bad);
    });
    show('Custom properties set here', s.customProperties);
    show('Pseudo-elements', s.pseudo);
    if (OPTIONS.fullComputed) show('All computed styles', s.computed);
  });
  show('Event listeners', info.eventListeners, false, () => log(info.eventListeners));
  show('Own JS properties', info.ownKeys, false, () => log(Object.fromEntries(info.ownKeys.map((k) => [k, el[k]]))));
  log('path', info.ancestors.join(' › '));
  log('%c$picked has all of this · copy(__elInspector.json()) copies it', MUTED);
  console.groupEnd();
}

// ---- Picking, API, lifecycle
function select(el) {
  if (!(el instanceof Element)) return console.warn('[inspector] not an element:', el);
  highlight(lastPicked = hovered = el, true);
  let info; try { info = collect(el); } catch (err) { return console.error('[inspector] could not read', el, err); }
  print(info);
  window.$picked = api.last = info;
  if (OPTIONS.once) { paused = true; setTimeout(stop, 400); } // swallow the follow-up click
}
const toJSON = (info = api.last) => info && JSON.stringify(info, (k, v) => (v instanceof Node ? undefined : v), 2);
const bound = []; // capture phase on window: runs before page handlers
function stop() {
  if (stopped) return;
  stopped = true;
  bound.forEach((a) => window.removeEventListener(...a));
  cancelAnimationFrame(raf); host.remove(); baseFrame?.remove();
  if (window.__elInspector === api) delete window.__elInspector;
  log('%c[inspector] off', MUTED);
}
function toggle(on = !active) { // pause/resume; while paused the page works normally
  active = !!on; down = hovered = null;
  highlight(active ? lastPicked : null, true);
  log(`%c[inspector] ${active ? 'inspecting' : 'paused · __elInspector.toggle() resumes'}`, MUTED);
  return active;
}
const api = { options: OPTIONS, stop, toggle, pick: select, json: toJSON, last: null };
window.__elInspector = api;
const capture = { capture: true }, passive = { capture: true, passive: true };
const refresh = () => shown.el && highlight(shown.el, shown.selected);
const onKey = (e) => e.key === 'Escape' && active && (e.preventDefault(), e.stopImmediatePropagation(), stop());
const onCancel = () => { if (down) highlight(lastPicked, true); down = null; }; // e.g. scrolling
bound.push(['pointerdown', onDown, capture], ['pointerup', onUp, capture], ['pointermove', onMove, passive],
  ['pointercancel', onCancel, capture], ['keydown', onKey, capture], ['scroll', refresh, passive],
  ['resize', refresh, passive], ...words('mousedown mouseup click dblclick').map((t) => [t, swallow, capture]),
  ...words('touchstart touchend').map((t) => [t, swallow, passive]));
bound.forEach((a) => window.addEventListener(...a));
log('%c[inspector] on%c  Click or tap an element to log it. __elInspector.toggle() pauses, Esc quits.', BADGE, MUTED);
})();