/*! lapizito-nitpik v0.2.0 | MIT License */
// Point at any element of a page, write a comment, send it somewhere you own.
// One file, no dependencies. Hidden unless the page is opened with ?feedback=on.
(function () {
  'use strict';

  var PARAM = 'feedback';
  var STORAGE_KEY = 'lapizito-nitpik';
  var TEXT_MAX = 200;
  var COMMENT_MAX = 5000;
  var STABLE_ATTRS = ['data-testid', 'data-test', 'data-cy', 'data-feedback-id'];
  var SEP = ' >> '; // between selectors of a shadow host / iframe and what is inside it

  // ---------- pure logic (exported for tests) ----------

  function isEnabled(win, forced) {
    if (forced) return true;
    var p = null;
    try { p = new URLSearchParams(win.location.search).get(PARAM); } catch (_) {}
    try {
      if (p === 'on') win.localStorage.setItem(STORAGE_KEY, '1');
      else if (p === 'off') win.localStorage.removeItem(STORAGE_KEY);
      else return win.localStorage.getItem(STORAGE_KEY) === '1';
    } catch (_) { /* storage blocked: the query param alone decides */ }
    return p === 'on';
  }

  function attrSelector(name, value) {
    return '[' + name + '="' + value.replace(/["\\]/g, '\\$&') + '"]';
  }

  function anchorFor(el) {
    if (el.id) return /^[A-Za-z_][\w-]*$/.test(el.id) ? '#' + el.id : attrSelector('id', el.id);
    for (var i = 0; i < STABLE_ATTRS.length; i++) {
      var v = el.getAttribute(STABLE_ATTRS[i]);
      if (v) return attrSelector(STABLE_ATTRS[i], v);
    }
    return '';
  }

  function matchesOnly(doc, selector, el) {
    try {
      var found = doc.querySelectorAll(selector);
      return found.length === 1 && found[0] === el;
    } catch (_) { return false; }
  }

  // Shortest "a > b > c" path that matches exactly this element inside its own
  // document or shadow root. Classes are skipped on purpose: build tools often
  // hash them, so they change per deploy.
  function getSelector(el) {
    var root = el.getRootNode();
    var parts = [];
    var node = el;
    while (node && node.nodeType === 1) {
      var anchor = anchorFor(node);
      if (anchor && matchesOnly(root, anchor, node)) { parts.unshift(anchor); break; }
      var tag = node.localName; // keeps SVG camelCase (clipPath), which CSS matches case-sensitively
      if (tag === 'html' || tag === 'body') { parts.unshift(tag); break; }
      var seg = tag, same = 0, index = 0;
      // parentNode, not parentElement: top-level children of a shadow root have siblings too
      for (var c = node.parentNode && node.parentNode.firstElementChild; c; c = c.nextElementSibling) {
        if (c.localName === tag) { same++; if (c === node) index = same; }
      }
      if (same > 1) seg += ':nth-of-type(' + index + ')';
      parts.unshift(seg);
      if (matchesOnly(root, parts.join(' > '), el)) break;
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  // Positional XPath inside the element's own document or shadow root.
  function getXPath(el) {
    var parts = [];
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      var i = 1;
      for (var s = n.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === n.localName) i++;
      var html = n.namespaceURI === 'http://www.w3.org/1999/xhtml';
      parts.unshift((html ? n.localName : '*[local-name()="' + n.localName + '"]') + '[' + i + ']');
    }
    return '/' + parts.join('/');
  }

  // From the outermost document down to el: each shadow host and same-origin iframe on the way.
  function hostChain(el, top) {
    var out = [];
    for (var n = el; n; ) {
      out.unshift(n);
      var root = n.getRootNode();
      n = root.host || (root !== top && root.defaultView && root.defaultView.frameElement) || null;
    }
    return out;
  }

  // Reverse of the " >> " selector chain: enter each shadow root / iframe in turn.
  // shortcut: a selector that itself contains " >> " (odd attribute value) breaks the split.
  function findElement(doc, selector) {
    var root = doc, el = null, parts = selector.split(SEP);
    for (var i = 0; i < parts.length; i++) {
      if (el) root = el.shadowRoot || el.contentDocument;
      el = root && root.querySelector(parts[i]);
      if (!el) return null;
    }
    return el;
  }

  // Box in the top window's coordinates, adding the offset of every iframe on the way.
  function topRect(el, top) {
    var r = el.getBoundingClientRect(), x = r.left, y = r.top, d = el.ownerDocument, f;
    while (d !== top && (f = d.defaultView && d.defaultView.frameElement)) {
      var fr = f.getBoundingClientRect();
      x += fr.left + f.clientLeft; y += fr.top + f.clientTop;
      d = f.ownerDocument;
    }
    return { x: x, y: y, width: r.width, height: r.height };
  }

  // Everything under a point, topmost first, entering open shadow roots and same-origin iframes.
  // Unlike event.target this sees what is under an overlay, disabled controls, and SVG parts.
  function stackAt(root, x, y, skip) {
    var out = [], list = root.elementsFromPoint ? root.elementsFromPoint(x, y) : [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i], inner = [];
      if (el === skip || out.indexOf(el) >= 0 || el.getRootNode() !== root) continue;
      try {
        if (el.shadowRoot) inner = stackAt(el.shadowRoot, x, y, skip);
        else if (el.localName === 'iframe') {
          var r = el.getBoundingClientRect();
          inner = stackAt(el.contentDocument, x - r.left - el.clientLeft, y - r.top - el.clientTop, skip);
        }
      } catch (_) { /* cross-origin iframe: stays a single element */ }
      out.push.apply(out, inner);
      out.push(el);
    }
    return out;
  }

  // stackAt plus children with pointer-events:none (icons, badges), which elementsFromPoint skips.
  function pointStack(doc, x, y, skip) {
    var stack = stackAt(doc, x, y, skip);
    for (var n = stack[0]; n; ) {
      var hit = null;
      for (var c = n.lastElementChild; c && !hit; c = c.previousElementSibling) {
        var r = topRect(c, doc);
        if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height && stack.indexOf(c) < 0) hit = c;
      }
      if (hit) stack.unshift(hit);
      n = hit;
    }
    return stack;
  }

  function clean(s, max) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max || TEXT_MAX); }

  // The page address without its query string (it can hold tokens or emails), unless full is set.
  function cleanUrl(href, base, full) {
    try {
      var u = new URL(href, base);
      if (full) u.searchParams.delete(PARAM); else u.search = '';
      return u.href;
    } catch (_) { return ''; }
  }

  function elementInfo(el, fullUrl) {
    var tag = el.localName;
    // Never read what people typed into fields.
    var isField = /^(input|textarea|select)$/.test(tag) || el.isContentEditable;
    var href = el.getAttribute('href');
    var info = {
      tag: tag,
      text: isField ? '' : clean(el.innerText || el.textContent),
      id: el.id || '',
      role: clean(el.getAttribute('role'), 100),
      label: clean(el.getAttribute('aria-label'), 100),
      alt: clean(el.getAttribute('alt'), 100),
      href: href ? cleanUrl(href, el.baseURI, fullUrl).slice(0, 500) : '',
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true'
    };
    var s = tag + (info.id ? '#' + info.id : '') + (info.role ? ' role=' + info.role : '') +
      (info.label ? ' aria-label="' + info.label + '"' : '') + (info.alt ? ' alt="' + info.alt + '"' : '') +
      (info.text ? ' "' + info.text.slice(0, 80) + '"' : '') + (info.href ? ' -> ' + info.href : '') +
      (info.disabled ? ' (disabled)' : '');
    info.summary = s;
    return info;
  }

  function mq(win, q) { return !!(win.matchMedia && win.matchMedia(q).matches); }

  function grab(re, ua) { var m = re.exec(ua); return m ? (m[1] || '').replace(/_/g, '.') : null; }

  var OS = [
    ['Windows', /Windows NT ([\d.]+)/], ['iOS', /(?:iPhone|CPU) OS ([\d_]+)/], ['Android', /Android ?([\d.]*)/],
    ['ChromeOS', /CrOS \S+ ([\d.]+)/], ['macOS', /Mac OS X ([\d_.]+)/], ['Linux', /Linux()/]
  ];
  var BROWSERS = [
    ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/], ['Opera', /OPR\/([\d.]+)/], ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/], ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/], ['Safari', /Version\/([\d.]+).*Safari/]
  ];

  function first(list, ua) {
    for (var i = 0; i < list.length; i++) { var v = grab(list[i][1], ua); if (v !== null) return [list[i][0], v]; }
    return ['', ''];
  }

  // No library: navigator.userAgentData when the browser has it, the user-agent string otherwise.
  // hints = result of userAgentData.getHighEntropyValues() (async, so fetched once at mount).
  function deviceInfo(win, hints) {
    var nav = win.navigator, ua = nav.userAgent || '', d = nav.userAgentData, h = hints || {};
    var s = win.screen || {};
    var touch = (nav.maxTouchPoints || 0) > 0;
    var ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touch); // iPadOS 13+ claims to be a Mac
    var os = first(OS, ua), br = first(BROWSERS, ua);
    if (ipad) os = ['iPadOS', grab(/CPU OS ([\d_]+)/, ua) || ''];
    var model = /iPhone|iPad/.exec(ua);
    model = model ? model[0] : ipad ? 'iPad' : grab(/Android [\d.]+; ([^;)]+?)(?: Build|\))/, ua) || '';
    if (model === 'K') model = ''; // Chrome's reduced user-agent hides the model
    if (d && d.brands) {
      var brand = d.brands.filter(function (b) { return !/Not.?A.?Brand|Chromium/i.test(b.brand); })[0] || d.brands[0];
      var full = (h.fullVersionList || []).filter(function (b) { return brand && b.brand === brand.brand; })[0];
      if (brand) br = [brand.brand.replace(/^(Google|Microsoft) /, ''), (full || brand).version];
    }
    if (h.platformVersion) os[1] = os[0] === 'Windows' ? (parseInt(h.platformVersion, 10) >= 13 ? '11' : '10') : h.platformVersion;
    if (h.model) model = h.model;
    var short = Math.min(s.width || 0, s.height || 0);
    var type = ipad || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'tablet'
      : (d ? d.mobile : /Mobi|iPhone|iPod/.test(ua)) ? 'mobile'
      : mq(win, '(pointer: coarse)') && touch ? (short >= 600 ? 'tablet' : 'mobile')
      : 'desktop';
    return { type: type, os: os[0], osVersion: os[1], browser: br[0], browserVersion: br[1], model: model, touch: touch };
  }

  // Keeps the last few JavaScript errors of the page: message and file only, nothing about the visitor.
  function trackErrors(win, max) {
    var list = [];
    function add(message, source) {
      list.push({ message: clean(message, 300), source: clean(String(source || '').split(/[?#]/)[0], 300) });
      if (list.length > (max || 5)) list.shift();
    }
    win.addEventListener('error', function (e) {
      add(e.message, e.filename ? e.filename + ':' + e.lineno + ':' + e.colno : '');
    });
    win.addEventListener('unhandledrejection', function (e) {
      var r = e.reason;
      add(r && r.message ? r.message : r, 'unhandledrejection');
    });
    return list;
  }

  // opts: { fullUrl, hints, errors }
  function buildPayload(win, el, comment, opts) {
    opts = opts || {};
    var doc = win.document, nav = win.navigator, s = win.screen || {};
    var path = hostChain(el, doc);
    var r = topRect(el, doc);
    var info = elementInfo(el, opts.fullUrl);
    var o = s.orientation && s.orientation.type;
    info.rect = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    return {
      comment: String(comment).trim().slice(0, COMMENT_MAX),
      url: cleanUrl(win.location.href, undefined, opts.fullUrl),
      title: doc.title,
      selector: path.map(getSelector).join(SEP),
      xpath: path.map(getXPath).join(SEP),
      element: info,
      device: deviceInfo(win, opts.hints),
      screen: { width: s.width || 0, height: s.height || 0 },
      viewport: { width: win.innerWidth, height: win.innerHeight, dpr: win.devicePixelRatio || 1 },
      orientation: o ? o.split('-')[0] : (win.innerWidth > win.innerHeight ? 'landscape' : 'portrait'),
      colorScheme: mq(win, '(prefers-color-scheme: dark)') ? 'dark' : 'light',
      reducedMotion: mq(win, '(prefers-reduced-motion: reduce)'),
      language: nav.language || '',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      scroll: { x: Math.round(win.scrollX || 0), y: Math.round(win.scrollY || 0) },
      online: nav.onLine !== false,
      errors: opts.errors ? opts.errors.slice() : undefined,
      userAgent: nav.userAgent,
      createdAt: new Date().toISOString()
    };
  }

  function mailtoHref(to, p) {
    var d = p.device || {};
    var body = p.comment + '\n\n---\nPage: ' + p.url + '\nElement: ' + p.selector +
      '\nSummary: ' + p.element.summary + '\nViewport: ' + p.viewport.width + 'x' + p.viewport.height +
      '\nDevice: ' + [d.type, d.os, d.osVersion, d.browser, d.browserVersion, d.model].filter(Boolean).join(' ');
    return 'mailto:' + to + '?subject=' + encodeURIComponent('Feedback: ' + p.title) +
      '&body=' + encodeURIComponent(body);
  }

  function send(win, cfg, payload) {
    if (typeof cfg.onSubmit === 'function') return Promise.resolve(cfg.onSubmit(payload));
    if (cfg.webhook) {
      return win.fetch(cfg.webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); });
    }
    if (cfg.email) { win.location.href = mailtoHref(cfg.email, payload); return Promise.resolve(); }
    return Promise.reject(new Error('No destination configured'));
  }

  var HOVER_EVENTS = ['pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'pointermove',
    'mouseover', 'mouseout', 'mouseenter', 'mouseleave', 'mousemove'];

  // CSS :hover can't be held from JS, so each same-origin `x:hover` rule gets a twin
  // `x[data-pf-hover]`, and freezing stamps that attribute on whatever is hovered now.
  // shortcut: rules inside shadow roots and cross-origin stylesheets are not copied.
  function holdHover(doc, on) {
    if (on && !doc.__pfHover) {
      doc.__pfHover = true;
      for (var i = 0; i < doc.styleSheets.length; i++) { try { twinHover(doc.styleSheets[i]); } catch (_) {} }
    }
    var old = doc.querySelectorAll('[data-pf-hover]');
    for (var j = 0; j < old.length; j++) old[j].removeAttribute('data-pf-hover');
    if (on) { var hov = doc.querySelectorAll(':hover'); for (var k = 0; k < hov.length; k++) hov[k].setAttribute('data-pf-hover', ''); }
  }

  function twinHover(group) {
    var rules = group.cssRules;
    for (var i = rules.length - 1; i >= 0; i--) {
      var r = rules[i];
      if (r.selectorText && r.selectorText.indexOf(':hover') >= 0) {
        try { group.insertRule(r.cssText.replace(/:hover/g, '[data-pf-hover]'), i + 1); } catch (_) {}
      } else if (r.cssRules) twinHover(r); // @media, @supports, @layer
    }
  }

  // ---------- UI ----------

  var PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  var CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  // Static markup only. Anything coming from the page or the user goes in via textContent.
  var TEMPLATE =
    '<style>' +
    ':host{all:initial}' +
    '*{box-sizing:border-box;font-family:system-ui,-apple-system,sans-serif}' +
    '.fab{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:2147483647;width:44px;height:44px;border-radius:50%;border:1px solid rgba(0,0,0,.2);background:#fff;color:#333;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;box-shadow:0 2px 8px rgba(0,0,0,.15)}' +
    '.fab[aria-pressed=true]{background:#0b6e63;color:#fff;border-color:#0b6e63}' +
    '.fab:focus-visible,button:focus-visible,textarea:focus-visible{outline:3px solid #2563eb;outline-offset:2px}' +
    'svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}' +
    '.hl{position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #0b6e63;background:rgba(11,110,99,.1);border-radius:4px;display:none}' +
    '.tip{position:fixed;pointer-events:none;z-index:2147483647;display:none;max-width:90vw;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:#0b6e63;color:#fff;font:12px/1.3 ui-monospace,Menlo,monospace;padding:3px 6px;border-radius:4px}' +
    '.fab.frozen{box-shadow:0 0 0 3px #2563eb}' +
    'dialog{border:0;border-radius:14px;padding:18px;width:min(420px,calc(100vw - 32px));color:#111;background:#fff;box-shadow:0 12px 40px rgba(0,0,0,.3)}' +
    'dialog::backdrop{background:rgba(0,0,0,.45)}' +
    'h2{font-size:16px;margin:0 0 10px}' +
    'label{display:block;font-size:13px;font-weight:600;margin:0 0 4px}' +
    '.target{font:12px/1.4 ui-monospace,Menlo,monospace;color:#444;background:#f3f3f3;border-radius:6px;padding:6px 8px;margin:0 0 12px;word-break:break-all;max-height:72px;overflow:auto;white-space:pre-wrap}' +
    'textarea{width:100%;min-height:96px;border:1px solid #bbb;border-radius:8px;padding:8px;font-size:16px;resize:vertical;color:inherit;background:inherit}' +
    '.err{color:#b91c1c;font-size:13px;margin:8px 0 0}' +
    '.err:empty{display:none}' +
    '.actions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}' +
    'button.b{border:0;border-radius:8px;min-height:40px;padding:8px 16px;font-size:14px;font-weight:600;cursor:pointer}' +
    '.cancel{background:#e5e5e5;color:#222}.send{background:#0b6e63;color:#fff}.send:disabled{opacity:.6;cursor:default}' +
    '.toast{position:fixed;left:50%;bottom:76px;transform:translateX(-50%);z-index:2147483647;background:#111;color:#fff;font-size:14px;padding:10px 14px;border-radius:8px;opacity:0;pointer-events:none;transition:opacity .2s}' +
    '.toast.show{opacity:.95}' +
    '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}' +
    '@media (prefers-color-scheme:dark){.fab{background:#262626;color:#ddd;border-color:rgba(255,255,255,.25)}dialog{background:#1f1f1f;color:#eee}.target{background:#2c2c2c;color:#ccc}.cancel{background:#3a3a3a;color:#eee}}' +
    '@media (prefers-reduced-motion:reduce){.toast{transition:none}}' +
    '</style>' +
    '<button type="button" class="fab" aria-pressed="false" aria-label="Give feedback on this page"></button>' +
    '<div class="hl"></div><div class="tip"></div>' +
    '<div class="toast" role="status" aria-live="polite"></div>' +
    '<dialog aria-labelledby="pf-title">' +
      '<form>' +
        '<h2 id="pf-title">Send feedback</h2>' +
        '<p class="target"></p>' +
        '<label for="pf-comment">Your comment</label>' +
        '<textarea id="pf-comment" required maxlength="' + COMMENT_MAX + '" placeholder="What is wrong, missing or confusing here?"></textarea>' +
        '<p class="err" role="alert"></p>' +
        '<div class="actions">' +
          '<button type="button" class="b cancel">Cancel</button>' +
          '<button type="submit" class="b send">Send</button>' +
        '</div>' +
      '</form>' +
    '</dialog>';

  function mount(win, cfg) {
    var doc = win.document;
    var host = doc.createElement('div');
    host.setAttribute('data-lapizito-nitpik', '');
    var root = host.attachShadow({ mode: 'open' }); // keeps the site's CSS out, and ours in
    root.innerHTML = TEMPLATE;
    doc.body.appendChild(host);

    var fab = root.querySelector('.fab');
    var hl = root.querySelector('.hl');
    var tip = root.querySelector('.tip');
    var toast = root.querySelector('.toast');
    var dialog = root.querySelector('dialog');
    var form = root.querySelector('form');
    var target = root.querySelector('.target');
    var textarea = root.querySelector('textarea');
    var err = root.querySelector('.err');
    var sendBtn = root.querySelector('.send');

    var picking = false, frozen = false, picked = null, toastTimer = 0, swallow = false;
    var stack = [], idx = 0, current = null, bound = [];
    var hints = null, ua = win.navigator.userAgentData;
    if (ua && ua.getHighEntropyValues) {
      ua.getHighEntropyValues(['model', 'platformVersion', 'fullVersionList']).then(function (h) { hints = h; }, function () {});
    }

    function say(msg) {
      toast.textContent = msg;
      toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 4500);
    }

    function show() {
      current = stack[idx] || null;
      if (!current) { hl.style.display = tip.style.display = 'none'; return; }
      var r = topRect(current, doc);
      hl.style.cssText = 'display:block;left:' + r.x + 'px;top:' + r.y + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
      tip.textContent = elementInfo(current, cfg.fullUrl).summary.slice(0, 90) +
        '  \u2191\u2193' + (stack.length > 1 ? ' ' + (idx + 1) + '/' + stack.length : '');
      tip.style.cssText = 'display:block;left:' + Math.max(0, r.x) + 'px;top:' + (r.y > 24 ? r.y - 24 : r.y + r.height + 2) + 'px';
    }

    // Keeps the chosen layer if the pointer is still over the same element (small mouse jitter).
    function probe(p) {
      var top = stack[0], next = pointStack(doc, p[0], p[1], host);
      idx = next[0] === top ? Math.min(idx, next.length - 1) : 0;
      stack = next;
      show();
    }

    // ↑ = parent / what is underneath, ↓ = back towards the innermost element.
    function step(dir) {
      if (stack.length > 1) idx = Math.max(0, Math.min(stack.length - 1, idx + dir));
      else if (current) {
        var n = dir > 0 ? current.parentElement || current.getRootNode().host : (current.shadowRoot || current).firstElementChild;
        if (n) { stack = [n]; idx = 0; }
      }
      show();
    }

    function setPicking(on) {
      picking = on;
      fab.setAttribute('aria-pressed', String(on));
      fab.innerHTML = on ? CROSS : PENCIL;
      fab.setAttribute('aria-label', on ? 'Cancel feedback mode' : 'Give feedback on this page');
      doc.documentElement.style.cursor = on ? 'crosshair' : '';
      if (!on) { stack = []; show(); }
      else { bindFrames(doc); say('Click an element, or Tab to it. \u2191/\u2193 (or Alt+wheel) picks its parent or what is underneath, Enter chooses. F freezes hover menus. Esc cancels.'); }
    }

    function setFrozen(on) {
      frozen = on;
      holdHover(doc, on);
      fab.classList.toggle('frozen', on);
      say(on ? 'Page frozen: hover menus stay open. Press F to unfreeze.' : 'Page unfrozen.');
    }

    function pick(el) {
      picked = el;
      setPicking(false);
      var info = elementInfo(el, cfg.fullUrl);
      target.textContent = info.summary + '\n' + hostChain(el, doc).map(getSelector).join(SEP);
      textarea.value = '';
      err.textContent = '';
      dialog.showModal();
      textarea.focus();
    }

    function isOurs(e) { return e.target === host; }
    function isTyping(e) {
      var t = e.composedPath ? e.composedPath()[0] : e.target;
      return /^(input|textarea|select)$/.test(t.localName) || t.isContentEditable;
    }
    function stop(e) { e.preventDefault(); e.stopImmediatePropagation(); }

    function onKey(e) {
      var k = e.key;
      if ((k === 'f' || k === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey && !dialog.open && !isTyping(e)) { stop(e); setFrozen(!frozen); return; }
      if (!picking) return;
      if (k === 'Escape') { setPicking(false); fab.focus(); }
      else if (k === 'ArrowUp' || k === 'ArrowDown') { stop(e); step(k === 'ArrowUp' ? 1 : -1); }
      else if (k === 'Enter' && !isOurs(e)) { stop(e); pick(current || e.target); }
    }

    // Listeners for the page and for every same-origin iframe in it (events don't leave an iframe).
    function bind(d, frame) {
      if (bound.indexOf(d) >= 0) return;
      bound.push(d);
      var w = d.defaultView;
      function pt(e) {
        var o = frame ? topRect(frame, doc) : { x: 0, y: 0 };
        return [e.clientX + o.x + (frame ? frame.clientLeft : 0), e.clientY + o.y + (frame ? frame.clientTop : 0)];
      }
      w.addEventListener('pointermove', function (e) { if (picking && !isOurs(e)) probe(pt(e)); }, true);
      d.addEventListener('focusin', function (e) { if (picking && !isOurs(e)) { stack = [e.target]; idx = 0; show(); } }, true);
      w.addEventListener('scroll', function () { if (picking && current) show(); }, { capture: true, passive: true });
      w.addEventListener('keydown', onKey, true);
      w.addEventListener('wheel', function (e) { if (picking && e.altKey) { stop(e); step(e.deltaY < 0 ? 1 : -1); } }, { capture: true, passive: false });
      // Swallow the page's own handlers while picking, so a tap on a link doesn't navigate.
      ['pointerdown', 'mousedown', 'mouseup'].forEach(function (type) {
        d.addEventListener(type, function (e) { if (picking && !isOurs(e)) e.stopPropagation(); }, true);
      });
      // Pick on pointerup, not click: disabled controls never get a click.
      d.addEventListener('pointerup', function (e) {
        if (!picking || isOurs(e)) return;
        e.stopPropagation();
        probe(pt(e));
        if (!current) return;
        swallow = true;
        setTimeout(function () { swallow = false; }, 500);
        pick(current);
      }, true);
      d.addEventListener('click', function (e) {
        if (isOurs(e) || !(picking || swallow)) return;
        stop(e);
        swallow = false;
        if (picking) pick(current || e.target);
      }, true);
    }

    function bindFrames(d) {
      var fs = d.querySelectorAll('iframe');
      for (var i = 0; i < fs.length; i++) {
        try { var cd = fs[i].contentDocument; if (cd && cd.defaultView) { bind(cd, fs[i]); bindFrames(cd); } } catch (_) {}
      }
    }

    fab.addEventListener('click', function () { setPicking(!picking); });
    bind(doc, null);
    // Frozen: the page's hover/leave handlers never hear the pointer move away, so JS menus stay open.
    // Registered after bind() so our own pointermove still runs.
    HOVER_EVENTS.forEach(function (type) {
      win.addEventListener(type, function (e) { if (frozen && !isOurs(e)) e.stopImmediatePropagation(); }, true);
    });

    root.querySelector('.cancel').addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('close', function () { picked = null; fab.focus(); });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!picked || !textarea.value.trim()) { textarea.focus(); return; }
      sendBtn.disabled = true;
      sendBtn.textContent = 'Sending\u2026';
      err.textContent = '';
      send(win, cfg, buildPayload(win, picked, textarea.value, { fullUrl: cfg.fullUrl, hints: hints, errors: cfg.errors })).then(function () {
        dialog.close();
        say('Thanks, your feedback was sent.');
      }, function (x) {
        err.textContent = 'Could not send: ' + (x && x.message ? x.message : 'unknown error');
      }).then(function () {
        sendBtn.disabled = false;
        sendBtn.textContent = 'Send';
      });
    });

    fab.innerHTML = PENCIL;
    return host;
  }

  var api = {
    isEnabled: isEnabled, getSelector: getSelector, getXPath: getXPath, findElement: findElement, elementInfo: elementInfo,
    pointStack: pointStack, deviceInfo: deviceInfo, trackErrors: trackErrors, holdHover: holdHover,
    buildPayload: buildPayload, mailtoHref: mailtoHref, send: send, mount: mount, TEMPLATE: TEMPLATE
  };

  if (typeof module === 'object' && module.exports) { module.exports = api; return; }

  var script = document.currentScript;
  var ds = (script && script.dataset) || {};
  var cfg = Object.assign({
    webhook: ds.webhook, email: ds.email, enabled: ds.enabled === 'true',
    fullUrl: ds.fullUrl === 'true', captureErrors: ds.captureErrors !== 'false'
  }, window.LapizitoNitpik || {});
  if (!isEnabled(window, cfg.enabled)) return;
  if (cfg.captureErrors) cfg.errors = trackErrors(window);
  if (document.body) mount(window, cfg);
  else document.addEventListener('DOMContentLoaded', function () { mount(window, cfg); });
})();
