/*! pencil-feedback v0.1.0 | MIT License */
// Point at any element of a page, write a comment, send it somewhere you own.
// One file, no dependencies. Hidden unless the page is opened with ?feedback=on.
(function () {
  'use strict';

  var PARAM = 'feedback';
  var STORAGE_KEY = 'pencil-feedback';
  var TEXT_MAX = 200;
  var COMMENT_MAX = 5000;
  var STABLE_ATTRS = ['data-testid', 'data-test', 'data-cy', 'data-feedback-id'];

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

  // Shortest "a > b > c" path that matches exactly this element. Classes are
  // skipped on purpose: build tools often hash them, so they change per deploy.
  function getSelector(el) {
    var doc = el.ownerDocument;
    var parts = [];
    var node = el;
    while (node && node.nodeType === 1) {
      var anchor = anchorFor(node);
      if (anchor && matchesOnly(doc, anchor, node)) { parts.unshift(anchor); break; }
      var tag = node.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body') { parts.unshift(tag); break; }
      var seg = tag;
      var parent = node.parentElement;
      if (parent) {
        var same = 0, index = 0;
        for (var c = parent.firstElementChild; c; c = c.nextElementSibling) {
          if (c.tagName === node.tagName) { same++; if (c === node) index = same; }
        }
        if (same > 1) seg += ':nth-of-type(' + index + ')';
      }
      parts.unshift(seg);
      if (matchesOnly(doc, parts.join(' > '), el)) break;
      node = parent;
    }
    return parts.join(' > ');
  }

  function elementInfo(el) {
    var tag = el.tagName.toLowerCase();
    // Never read what people typed into fields.
    var isField = /^(input|textarea|select)$/.test(tag) || el.isContentEditable;
    var text = isField ? '' : (el.innerText || el.textContent || '');
    return { tag: tag, text: text.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX) };
  }

  function buildPayload(win, el, comment) {
    var url = new URL(win.location.href);
    url.searchParams.delete(PARAM);
    var r = el.getBoundingClientRect();
    var info = elementInfo(el);
    return {
      comment: String(comment).trim().slice(0, COMMENT_MAX),
      url: url.href,
      title: win.document.title,
      selector: getSelector(el),
      element: {
        tag: info.tag,
        text: info.text,
        rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
      },
      viewport: { width: win.innerWidth, height: win.innerHeight, dpr: win.devicePixelRatio || 1 },
      userAgent: win.navigator.userAgent,
      createdAt: new Date().toISOString()
    };
  }

  function mailtoHref(to, p) {
    var body = p.comment + '\n\n---\nPage: ' + p.url + '\nElement: ' + p.selector +
      '\nText: ' + p.element.text + '\nViewport: ' + p.viewport.width + 'x' + p.viewport.height;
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
    '<div class="hl"></div>' +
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
    host.setAttribute('data-pencil-feedback', '');
    var root = host.attachShadow({ mode: 'open' }); // keeps the site's CSS out, and ours in
    root.innerHTML = TEMPLATE;
    doc.body.appendChild(host);

    var fab = root.querySelector('.fab');
    var hl = root.querySelector('.hl');
    var toast = root.querySelector('.toast');
    var dialog = root.querySelector('dialog');
    var form = root.querySelector('form');
    var target = root.querySelector('.target');
    var textarea = root.querySelector('textarea');
    var err = root.querySelector('.err');
    var sendBtn = root.querySelector('.send');

    var picking = false, current = null, picked = null, toastTimer = 0;

    function say(msg) {
      toast.textContent = msg;
      toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 3500);
    }

    function highlight(el) {
      current = el;
      if (!el) { hl.style.display = 'none'; return; }
      var r = el.getBoundingClientRect();
      hl.style.cssText = 'display:block;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
    }

    function setPicking(on) {
      picking = on;
      fab.setAttribute('aria-pressed', String(on));
      fab.innerHTML = on ? CROSS : PENCIL;
      fab.setAttribute('aria-label', on ? 'Cancel feedback mode' : 'Give feedback on this page');
      doc.documentElement.style.cursor = on ? 'crosshair' : '';
      if (!on) highlight(null);
      if (on) say('Feedback mode: click an element, or Tab to it and press Enter. Esc cancels.');
    }

    function pick(el) {
      picked = el;
      setPicking(false);
      var info = elementInfo(el);
      target.textContent = getSelector(el) + (info.text ? '\n' + info.text : '');
      textarea.value = '';
      err.textContent = '';
      dialog.showModal();
      textarea.focus();
    }

    function isOurs(e) { return e.target === host; }

    fab.addEventListener('click', function () { setPicking(!picking); });

    doc.addEventListener('pointermove', function (e) {
      if (picking) highlight(isOurs(e) ? null : e.target);
    }, true);
    doc.addEventListener('focusin', function (e) {
      if (picking && !isOurs(e)) highlight(e.target);
    }, true);
    win.addEventListener('scroll', function () { if (picking && current) highlight(current); }, { capture: true, passive: true });

    // Swallow the page's own handlers while picking, so a tap on a link doesn't navigate.
    ['pointerdown', 'mousedown', 'mouseup', 'pointerup'].forEach(function (type) {
      doc.addEventListener(type, function (e) { if (picking && !isOurs(e)) e.stopPropagation(); }, true);
    });
    doc.addEventListener('click', function (e) {
      if (!picking || isOurs(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      pick(e.target);
    }, true);
    doc.addEventListener('keydown', function (e) {
      if (!picking) return;
      if (e.key === 'Escape') { setPicking(false); fab.focus(); }
      else if (e.key === 'Enter' && !isOurs(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        pick(e.target);
      }
    }, true);

    root.querySelector('.cancel').addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('close', function () { picked = null; fab.focus(); });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!picked || !textarea.value.trim()) { textarea.focus(); return; }
      sendBtn.disabled = true;
      sendBtn.textContent = 'Sending…';
      err.textContent = '';
      send(win, cfg, buildPayload(win, picked, textarea.value)).then(function () {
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
    isEnabled: isEnabled, getSelector: getSelector, elementInfo: elementInfo,
    buildPayload: buildPayload, mailtoHref: mailtoHref, send: send, mount: mount, TEMPLATE: TEMPLATE
  };

  if (typeof module === 'object' && module.exports) { module.exports = api; return; }

  var script = document.currentScript;
  var ds = (script && script.dataset) || {};
  var cfg = Object.assign({ webhook: ds.webhook, email: ds.email, enabled: ds.enabled === 'true' }, window.PencilFeedback || {});
  if (!isEnabled(window, cfg.enabled)) return;
  if (document.body) mount(window, cfg);
  else document.addEventListener('DOMContentLoaded', function () { mount(window, cfg); });
})();
