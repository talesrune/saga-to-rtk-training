/*
 * Element Inspector for the DevTools console
 * ------------------------------------------
 * Paste into the Console and press Enter. Then click (mouse) or tap (touch)
 * any element on the page: its properties and styles are logged to the console.
 *
 *   Esc  or  __elInspector.stop()   turn it off
 *   $picked                         everything collected for the last pick
 *   copy(__elInspector.json())      copy the last pick as JSON
 *   __elInspector.pick($0)          log any element, e.g. the one selected in Elements
 *   __elInspector.options           change the settings below while it runs
 *
 * Works in Chrome/Edge, Firefox and Safari, including device emulation and
 * remote debugging of phones. To inspect inside an <iframe>, switch the
 * console's JavaScript context to that frame and paste it there.
 */
(() => {
  'use strict';

  const OPTIONS = {
    once: false,             // true = turn off after the first pick
    blockPageActions: true,  // stop links, buttons and page handlers firing while inspecting
    hoverHighlight: true,    // outline the element under the mouse before you click
    diffDefaults: true,      // list styles that differ from the browser default for that tag
    matchedRules: true,      // list CSS rules (same-origin stylesheets) that match the element
    fullComputed: false,     // also print every computed property (~400 rows)
    revealInElements: false, // jump to the picked node in the Elements panel
    tapSlop: 10,             // px a pointer may move and still count as a click/tap
    longPressMs: 600,        // touches held longer than this are ignored
  };

  if (window.__elInspector) window.__elInspector.stop(); // re-running replaces the old instance

  // Console utilities only exist while console code is being evaluated,
  // so keep references for use inside event handlers later.
  const consoleUtils = {
    inspect: typeof inspect === 'function' ? inspect : null,
    getEventListeners: typeof getEventListeners === 'function' ? getEventListeners : null,
  };

  const BADGE = 'background:#1f2937;color:#fff;padding:2px 6px;border-radius:3px;font-weight:600';
  const MUTED = 'color:#6b7280';
  const SIDES = ['top', 'right', 'bottom', 'left'];
  const fmt = (n) => Math.round(n * 100) / 100;
  const isEmpty = (o) => !o || Object.keys(o).length === 0;
  const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  const parentOf = (n) => n.parentElement || (n.parentNode instanceof ShadowRoot ? n.parentNode.host : null);

  function describe(el) {
    let s = el.localName;
    if (el.id) s += '#' + el.id;
    const cls = (el.getAttribute('class') || '').trim();
    if (cls) s += '.' + cls.split(/\s+/).join('.');
    return s.length > 80 ? s.slice(0, 79) + '…' : s;
  }

  // ---------------------------------------------------------------------------
  // Highlight overlay. Shadow DOM + inline styles keep it safe from page CSS,
  // CSP and Trusted Types; pointer-events:none keeps it out of hit-testing.
  // ---------------------------------------------------------------------------
  const host = document.createElement('div');
  host.setAttribute('data-el-inspector', '');
  host.style.cssText = ['all:initial', 'position:fixed', 'inset:0', 'width:100vw', 'height:100vh', 'margin:0',
    'padding:0', 'border:0', 'background:transparent', 'overflow:visible', 'pointer-events:none',
    'z-index:2147483647', 'display:block'].map((d) => d + ' !important').join(';');
  const shadow = host.attachShadow({ mode: 'open' });
  const box = document.createElement('div');
  const label = document.createElement('div');
  box.style.cssText = 'position:fixed;box-sizing:border-box;pointer-events:none;display:none;outline-offset:-1px';
  label.style.cssText = 'position:fixed;pointer-events:none;display:none;max-width:90vw;overflow:hidden;' +
    'text-overflow:ellipsis;white-space:nowrap;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;' +
    'color:#fff;background:#1f2937;padding:1px 6px;border-radius:3px;box-shadow:0 1px 4px rgba(0,0,0,.3)';
  shadow.append(box, label);
  document.documentElement.appendChild(host);
  try { host.setAttribute('popover', 'manual'); host.showPopover(); } catch { /* no top layer; z-index will do */ }

  let shown = { el: null, selected: false };
  function highlight(el, selected = false) {
    shown = { el, selected };
    if (!el || !el.isConnected) { box.style.display = label.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    const [fill, line] = selected ? ['rgba(52,168,83,.25)', '#34a853'] : ['rgba(66,133,244,.2)', '#4285f4'];
    Object.assign(box.style, {
      display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
      background: fill, outline: `2px solid ${line}`,
    });
    label.textContent = `${selected ? '✓ ' : ''}${describe(el)}  ${fmt(r.width)} × ${fmt(r.height)}`;
    label.style.display = 'block';
    const lh = label.offsetHeight, lw = label.offsetWidth;
    label.style.top = `${r.top - lh - 4 >= 0 ? r.top - lh - 4 : Math.min(r.bottom + 4, innerHeight - lh)}px`;
    label.style.left = `${Math.max(4, Math.min(r.left, innerWidth - lw - 4))}px`;
  }

  // ---------------------------------------------------------------------------
  // Pointer handling: one code path for mouse clicks, pen and single taps.
  // A press counts as a pick if it ends close to where it started (not a drag
  // or scroll) and, for touch, isn't a long-press.
  // ---------------------------------------------------------------------------
  let down = null;       // pending press: { id, x, y, t, type }
  let hovered = null;
  let lastPicked = null;
  let rafId = 0;
  let paused = false;
  let stopped = false;

  function swallow(e) {
    if (!OPTIONS.blockPageActions) return;
    if (typeof e.button === 'number' && e.button !== 0) return; // leave right/middle clicks alone
    e.stopImmediatePropagation();
    if (e.cancelable && /^(mouse|click|dblclick)/.test(e.type)) e.preventDefault(); // no focus, selection, navigation
  }

  function pointAt(e) {
    let el = document.elementFromPoint(e.clientX, e.clientY);
    while (el && el.shadowRoot) { // descend into open shadow roots
      const inner = el.shadowRoot.elementFromPoint(e.clientX, e.clientY);
      if (!inner || inner === el) break;
      el = inner;
    }
    if (el) return el;
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    return t instanceof Element ? t : null;
  }

  function onPointerDown(e) {
    if (!e.isPrimary || e.button !== 0) return;
    swallow(e);
    if (paused) return;
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, type: e.pointerType };
    if (e.pointerType === 'touch') highlight(pointAt(e)); // no hover on touch, so preview on press
  }

  function onPointerUp(e) {
    const d = down;
    if (!d || d.id !== e.pointerId) return;
    down = null;
    swallow(e);
    if (paused) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > OPTIONS.tapSlop) return;       // drag, not a click
    if (d.type === 'touch' && e.timeStamp - d.t > OPTIONS.longPressMs) return;         // long-press
    const el = pointAt(e);
    if (el) select(el);
  }

  function onPointerCancel() { // the browser took the gesture over (e.g. scrolling)
    down = null;
    highlight(lastPicked, true);
  }

  function onPointerMove(e) {
    if (!OPTIONS.hoverHighlight || paused || down || e.pointerType === 'touch') return;
    const pt = { clientX: e.clientX, clientY: e.clientY };
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      const el = pointAt(pt);
      if (el && el !== hovered) { hovered = el; highlight(el, el === lastPicked); }
    });
  }

  function onKeyDown(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    stop();
  }

  const refresh = () => { if (shown.el) highlight(shown.el, shown.selected); };

  // ---------------------------------------------------------------------------
  // Collecting
  // ---------------------------------------------------------------------------
  function cssPath(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === Node.ELEMENT_NODE; n = n.parentElement) {
      const root = n.getRootNode();
      if (n.id) {
        const sel = '#' + CSS.escape(n.id);
        if (root.querySelectorAll(sel).length === 1) { parts.unshift(sel); break; }
      }
      let part = n.localName;
      const siblings = n.parentNode && n.parentNode.children ? [...n.parentNode.children] : [];
      const same = siblings.filter((c) => c.localName === n.localName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(n) + 1})`;
      parts.unshift(part);
    }
    const sel = parts.join(' > ');
    const root = el.getRootNode();
    return root instanceof ShadowRoot ? `${cssPath(root.host)} >>> ${sel}` : sel; // >>> marks a shadow boundary
  }

  function xPath(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === Node.ELEMENT_NODE; n = n.parentNode) {
      let i = 1;
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === n.localName) i++;
      parts.unshift(`${n.localName}[${i}]`);
    }
    return '/' + parts.join('/');
  }

  function textPreview(el, max = 200) {
    const t = (el.textContent || '').slice(0, max * 10).replace(/\s+/g, ' ').trim();
    return t.length > max ? t.slice(0, max) + '…' : t;
  }

  const DOM_PROPS = ['type', 'name', 'value', 'checked', 'indeterminate', 'selected', 'selectedIndex', 'disabled',
    'readOnly', 'required', 'multiple', 'placeholder', 'validationMessage', 'href', 'target', 'src', 'currentSrc',
    'alt', 'naturalWidth', 'naturalHeight', 'videoWidth', 'videoHeight', 'paused', 'currentTime', 'title', 'lang',
    'dir', 'tabIndex', 'hidden', 'inert', 'open', 'isContentEditable', 'draggable'];
  const FORM_TAGS = /^(input|select|textarea|button|option|fieldset|output)$/;
  const FORM_FLAGS = new Set(['checked', 'disabled', 'readOnly', 'required']);

  function domProps(el) {
    const out = {};
    const formish = FORM_TAGS.test(el.localName);
    for (const p of DOM_PROPS) {
      if (!(p in el)) continue;
      let v;
      try { v = el[p]; } catch { continue; }
      if (v == null || v === '' || typeof v === 'object' || typeof v === 'function' || Number.isNaN(v)) continue;
      if (v === false && !(formish && FORM_FLAGS.has(p))) continue;
      out[p] = v;
    }
    if (typeof el.checkVisibility === 'function') {
      out.visible = el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true });
    }
    return out;
  }

  function boxModel(el, cs, r) {
    const pxOrRaw = (v) => (v.endsWith('px') ? fmt(parseFloat(v)) : v);
    const sides = (prefix, suffix = '') =>
      Object.fromEntries(SIDES.map((s) => [s, pxOrRaw(cs.getPropertyValue(`${prefix}-${s}${suffix}`))]));
    const margin = sides('margin'), border = sides('border', '-width'), padding = sides('padding');
    const n = (o, s) => (typeof o[s] === 'number' ? o[s] : 0);
    return {
      rect: { x: fmt(r.left), y: fmt(r.top), width: fmt(r.width), height: fmt(r.height) }, // border box, viewport px
      page: { x: fmt(r.left + scrollX), y: fmt(r.top + scrollY) },
      content: {
        width: fmt(Math.max(0, r.width - n(border, 'left') - n(border, 'right') - n(padding, 'left') - n(padding, 'right'))),
        height: fmt(Math.max(0, r.height - n(border, 'top') - n(border, 'bottom') - n(padding, 'top') - n(padding, 'bottom'))),
      },
      margin, border, padding,
      boxSizing: cs.boxSizing,
      scroll: { width: el.scrollWidth, height: el.scrollHeight, top: fmt(el.scrollTop), left: fmt(el.scrollLeft) },
    };
  }

  const KEY_STYLES = ['display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'box-sizing', 'width',
    'height', 'min-width', 'max-width', 'min-height', 'max-height', 'overflow-x', 'overflow-y', 'border-top',
    'border-right', 'border-bottom', 'border-left', 'border-radius', 'outline', 'color', 'background-color',
    'background-image', 'opacity', 'visibility', 'box-shadow', 'font-family', 'font-size', 'font-weight',
    'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line',
    'white-space', 'transform', 'filter', 'transition', 'animation-name', 'cursor', 'pointer-events'];
  const FLEX_CONTAINER = ['flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-content', 'gap'];
  const GRID_CONTAINER = ['grid-template-columns', 'grid-template-rows', 'grid-auto-flow', 'justify-items', 'align-items', 'gap'];
  const FLEX_ITEM = ['flex-grow', 'flex-shrink', 'flex-basis', 'align-self', 'order'];
  const GRID_ITEM = ['grid-column', 'grid-row', 'justify-self', 'align-self'];
  const OFFSETS = new Set(['top', 'right', 'bottom', 'left']);

  function keyStyles(el, cs) {
    const props = [...KEY_STYLES];
    if (cs.display.includes('flex')) props.push(...FLEX_CONTAINER);
    if (cs.display.includes('grid')) props.push(...GRID_CONTAINER);
    const parent = parentOf(el);
    const pd = parent ? getComputedStyle(parent).display : '';
    if (pd.includes('flex')) props.push(...FLEX_ITEM);
    if (pd.includes('grid')) props.push(...GRID_ITEM);
    const out = {};
    for (const p of new Set(props)) {
      if (cs.position === 'static' && OFFSETS.has(p)) continue;
      const v = cs.getPropertyValue(p);
      if (v) out[p] = v; // some browsers return "" for shorthands
    }
    return out;
  }

  // Browser defaults come from a same-tag element in a hidden blank iframe.
  let baseFrame = null;
  const baseCache = new Map();
  function baselineStyle(el) {
    if (!baseFrame) {
      baseFrame = document.createElement('iframe');
      baseFrame.setAttribute('aria-hidden', 'true');
      baseFrame.tabIndex = -1;
      baseFrame.style.cssText = ['position:fixed', 'left:-10000px', 'top:0', 'width:300px', 'height:150px',
        'visibility:hidden', 'pointer-events:none', 'border:0'].map((d) => d + ' !important').join(';');
      document.documentElement.appendChild(baseFrame);
    }
    const doc = baseFrame.contentDocument;
    const key = `${el.namespaceURI}|${el.localName}`;
    let b = baseCache.get(key);
    if (!b || !b.isConnected || b.ownerDocument !== doc) {
      if (el.localName === 'html') b = doc.documentElement;
      else if (el.localName === 'body') b = doc.body;
      else {
        b = doc.createElementNS(el.namespaceURI || 'http://www.w3.org/1999/xhtml', el.localName);
        doc.body.appendChild(b);
      }
      baseCache.set(key, b);
    }
    return baseFrame.contentWindow.getComputedStyle(b);
  }

  const SIZE_DEPENDENT = new Set(['width', 'height', 'inline-size', 'block-size', 'transform-origin', 'perspective-origin']);
  function diffFromDefaults(el, cs) {
    let base;
    try { base = baselineStyle(el); } catch { return null; }
    const out = {};
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i];
      if (SIZE_DEPENDENT.has(p)) continue; // always differ; already shown in key styles / box model
      const v = cs.getPropertyValue(p);
      if (v !== base.getPropertyValue(p)) out[p] = v;
    }
    return sortKeys(out);
  }

  // Splits "a, b:is(c, d)" at top-level commas only.
  function splitSelectorList(sel) {
    const parts = [];
    let depth = 0, quote = null, cur = '';
    for (let i = 0; i < sel.length; i++) {
      const c = sel[i];
      if (c === '\\') { cur += c + (sel[++i] ?? ''); continue; }
      if (quote) { if (c === quote) quote = null; cur += c; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  }

  function matchesSelector(el, sel) {
    try { return el.matches(sel); } catch { /* one bad part (e.g. ::before) breaks the whole list */ }
    return splitSelectorList(sel).some((s) => { try { return el.matches(s); } catch { return false; } });
  }

  // CSS nesting: "&" means the parent selector; no "&" means a descendant of it.
  const resolveNested = (sel, parent) => splitSelectorList(sel)
    .map((s) => (s.includes('&') ? s.replace(/&/g, `:is(${parent})`) : `:is(${parent}) ${s}`))
    .join(', ');

  const ruleIs = (rule, name) => typeof window[name] === 'function' && rule instanceof window[name];

  function matchedRules(el) {
    const root = el.getRootNode();
    const styleEls = root.querySelectorAll ? [...root.querySelectorAll('style')] : [];
    const sheets = [...(root.styleSheets || []), ...(root.adoptedStyleSheets || [])];
    const rules = [], unreadable = [], customNames = new Set();

    const sheetLabel = (sheet) => {
      if (sheet.href) return sheet.href;
      const node = sheet.ownerNode;
      if (node) return `<${node.localName}> #${styleEls.indexOf(node) + 1}${node.id ? ` (id="${node.id}")` : ''}`;
      return 'constructed stylesheet';
    };
    const addMatch = (selector, style, source, conds) => {
      rules.push({ selector, declarations: style.cssText, source, at: conds.join(' › ') });
      for (let i = 0; i < style.length; i++) if (style[i].startsWith('--')) customNames.add(style[i]);
    };

    const visit = (list, source, conds, parentSel) => {
      for (const rule of list) {
        if (rule instanceof CSSStyleRule) {
          const sel = parentSel ? resolveNested(rule.selectorText, parentSel) : rule.selectorText;
          if (matchesSelector(el, sel)) addMatch(sel, rule.style, source, conds);
          if (rule.cssRules && rule.cssRules.length) visit(rule.cssRules, source, conds, sel);
        } else if (ruleIs(rule, 'CSSNestedDeclarations')) {
          if (parentSel && matchesSelector(el, parentSel)) addMatch(parentSel, rule.style, source, conds);
        } else if (rule instanceof CSSMediaRule) {
          if (matchMedia(rule.media.mediaText).matches) {
            visit(rule.cssRules, source, [...conds, `@media ${rule.media.mediaText}`], parentSel);
          }
        } else if (ruleIs(rule, 'CSSSupportsRule')) {
          if (CSS.supports(rule.conditionText)) visit(rule.cssRules, source, [...conds, `@supports ${rule.conditionText}`], parentSel);
        } else if (rule instanceof CSSImportRule) {
          const s = rule.styleSheet;
          if (s && (!rule.media.mediaText || matchMedia(rule.media.mediaText).matches)) read(s, s.href || rule.href, conds);
        } else if (ruleIs(rule, 'CSSLayerBlockRule')) {
          visit(rule.cssRules, source, [...conds, `@layer ${rule.name || '(anonymous)'}`], parentSel);
        } else if (ruleIs(rule, 'CSSContainerRule')) {
          visit(rule.cssRules, source, [...conds, `@container ${rule.conditionText} (not evaluated)`], parentSel);
        } else if (ruleIs(rule, 'CSSScopeRule')) {
          visit(rule.cssRules, source, [...conds, '@scope (approximate)'], parentSel);
        }
      }
    };
    const read = (sheet, source, conds = []) => {
      let list;
      try { list = sheet.cssRules; } catch { unreadable.push(source); return; } // cross-origin
      if (list) visit(list, source, conds, null);
    };

    for (const sheet of sheets) {
      if (sheet.disabled) continue;
      if (sheet.media && sheet.media.mediaText && !matchMedia(sheet.media.mediaText).matches) continue;
      read(sheet, sheetLabel(sheet));
    }
    return { rules, unreadable, customNames };
  }

  function pseudoElements(el, cs) {
    const out = {};
    for (const p of ['::before', '::after', '::marker']) {
      let s;
      try { s = getComputedStyle(el, p); } catch { continue; }
      const content = s.getPropertyValue('content');
      const present = p === '::marker'
        ? cs.display.includes('list-item')
        : Boolean(content) && content !== 'none' && content !== 'normal';
      if (!present) continue;
      out[p] = {
        content, display: s.display, position: s.position, width: s.width, height: s.height,
        color: s.color, background: s.backgroundColor, 'font-size': s.fontSize,
      };
    }
    return out;
  }

  function snapshot(cs) {
    const o = {};
    for (let i = 0; i < cs.length; i++) o[cs[i]] = cs.getPropertyValue(cs[i]);
    return o;
  }

  function listenersOf(el) {
    if (!consoleUtils.getEventListeners) return null;
    try { return consoleUtils.getEventListeners(el); } catch { return null; }
  }

  function collect(el) {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const root = el.getRootNode();
    const matched = OPTIONS.matchedRules ? matchedRules(el) : null;
    const customNames = matched ? matched.customNames : new Set();
    if (el.style) for (let i = 0; i < el.style.length; i++) if (el.style[i].startsWith('--')) customNames.add(el.style[i]);
    const ancestors = [];
    for (let n = el; n; n = parentOf(n)) ancestors.unshift(describe(n));

    return {
      element: el,
      selector: cssPath(el),
      xpath: root === document ? xPath(el) : null,
      inShadowDOM: root instanceof ShadowRoot,
      tag: el.localName,
      id: el.id || null,
      classes: [...el.classList],
      text: textPreview(el),
      attributes: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
      dataset: el.dataset ? { ...el.dataset } : {},
      properties: domProps(el),
      box: boxModel(el, cs, rect),
      styles: {
        inline: (el.style && el.style.cssText) || '',
        key: keyStyles(el, cs),
        nonDefault: OPTIONS.diffDefaults ? diffFromDefaults(el, cs) : null,
        matchedRules: matched ? matched.rules : null,
        unreadableSheets: matched ? matched.unreadable : [],
        customProperties: Object.fromEntries([...customNames].sort().map((n) => [n, cs.getPropertyValue(n).trim()])),
        pseudo: pseudoElements(el, cs),
        computed: snapshot(cs),
      },
      eventListeners: listenersOf(el),
      ownKeys: Object.keys(el), // expandos, e.g. framework internals attached to the node
      ancestors,
      pickedAt: new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Printing
  // ---------------------------------------------------------------------------
  function section(title, body, { open = false, skip = false } = {}) {
    if (skip) return;
    if (open) console.group(title); else console.groupCollapsed(title);
    try { body(); } finally { console.groupEnd(); }
  }

  function print(info) {
    const { element: el, box: b, styles: s } = info;
    console.group(`%c${describe(el)}%c  ${b.rect.width} × ${b.rect.height} at (${b.rect.x}, ${b.rect.y})`, BADGE, MUTED);
    console.log('element ', el);
    console.log('selector', info.selector);
    if (info.xpath) console.log('xpath   ', info.xpath);
    if (info.text) console.log('text    ', info.text);

    section('Attributes', () => console.table(info.attributes), { open: true, skip: isEmpty(info.attributes) });
    section('DOM properties', () => console.table(info.properties), { skip: isEmpty(info.properties) });
    section('Box model (px)', () => {
      console.table({ margin: b.margin, border: b.border, padding: b.padding });
      console.log('border box', b.rect, ' content', b.content, ' box-sizing:', b.boxSizing);
      console.log('page offset', b.page, ' scroll', b.scroll);
    }, { open: true });

    section('Styles', () => {
      if (s.inline) console.log('inline style:', s.inline);
      section('Key computed styles', () => console.table(s.key), { open: true });
      if (s.nonDefault) {
        section(`Differs from browser default (${Object.keys(s.nonDefault).length})`, () => console.table(s.nonDefault));
      }
      if (s.matchedRules) {
        section(`Matched CSS rules (${s.matchedRules.length}) · stylesheet order, later wins at equal specificity`, () => {
          if (s.matchedRules.length) console.table(s.matchedRules);
          if (s.unreadableSheets.length) {
            console.log(`%c${s.unreadableSheets.length} cross-origin stylesheet(s) can't be read from script; ` +
              'check Elements › Styles for their rules:', MUTED, s.unreadableSheets);
          }
        });
      }
      section('Custom properties set here', () => console.table(s.customProperties), { skip: isEmpty(s.customProperties) });
      section('Pseudo-elements', () => console.table(s.pseudo), { skip: isEmpty(s.pseudo) });
      if (OPTIONS.fullComputed) section('All computed styles', () => console.table(s.computed));
    }, { open: true });

    section('Event listeners', () => console.log(info.eventListeners), { skip: isEmpty(info.eventListeners) });
    section('Own JS properties', () => console.log(Object.fromEntries(info.ownKeys.map((k) => [k, el[k]]))),
      { skip: !info.ownKeys.length });
    console.log('path', info.ancestors.join(' › '));
    console.log('%c$picked holds all of this (incl. every computed style) · copy(__elInspector.json()) copies it as JSON', MUTED);
    console.groupEnd();
  }

  // ---------------------------------------------------------------------------
  // Picking, API, lifecycle
  // ---------------------------------------------------------------------------
  const history = [];

  function select(el) {
    if (!(el instanceof Element)) { console.warn('[inspector] not an element:', el); return; }
    lastPicked = hovered = el;
    highlight(el, true);
    let info;
    try { info = collect(el); } catch (err) { console.error('[inspector] could not read element', el, err); return; }
    print(info);
    history.push(info);
    if (history.length > 50) history.shift();
    window.$picked = info;
    if (OPTIONS.revealInElements && consoleUtils.inspect) { try { consoleUtils.inspect(el); } catch { /* ignore */ } }
    if (OPTIONS.once) { paused = true; setTimeout(stop, 400); } // keep swallowing the click that follows
  }

  function toJSON(info = history[history.length - 1]) {
    if (!info) return '';
    const seen = new WeakSet();
    return JSON.stringify(info, (k, v) => {
      if (v instanceof Node || typeof v === 'function') return undefined;
      if (v && typeof v === 'object') { if (seen.has(v)) return '[circular]'; seen.add(v); }
      return v;
    }, 2);
  }

  const bound = [];
  function listen(type, fn, opts = {}) {
    const o = { capture: true, ...opts };
    window.addEventListener(type, fn, o);
    bound.push([type, fn, o]);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    for (const [type, fn, o] of bound) window.removeEventListener(type, fn, o);
    cancelAnimationFrame(rafId);
    host.remove();
    if (baseFrame) baseFrame.remove();
    if (window.__elInspector === api) delete window.__elInspector;
    console.log('%c[inspector] off', MUTED);
  }

  const api = {
    options: OPTIONS,
    history,
    stop,
    pick: select,
    json: toJSON,
    get last() { return history[history.length - 1] || null; },
  };
  window.__elInspector = api;

  listen('pointerdown', onPointerDown);
  listen('pointerup', onPointerUp);
  listen('pointercancel', onPointerCancel);
  listen('pointermove', onPointerMove, { passive: true });
  for (const t of ['mousedown', 'mouseup', 'click', 'dblclick']) listen(t, swallow);
  for (const t of ['touchstart', 'touchend']) listen(t, swallow, { passive: true });
  listen('keydown', onKeyDown);
  listen('scroll', refresh, { passive: true });
  listen('resize', refresh, { passive: true });

  console.log('%c[inspector] on%c  Click or tap an element to log it. Esc or __elInspector.stop() to quit.', BADGE, MUTED);
})();