import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const pf = require('../lapizito-nitpik.js');

const PAGE = `<!doctype html><html><head><title>Shop</title></head><body>
  <nav><a href="/">Home</a><a href="/a">A</a><a href="/b">B</a></nav>
  <main>
    <h1 id="1 weird &quot;id">Title</h1>
    <section data-testid="plans"><div class="x1"><p>One</p><p>Two</p></div><div class="x1"><p>Three</p></div></section>
    <ul><li>a</li><li>b <span>inner</span></li><li>c</li></ul>
    <div data-testid="dup"><b>x</b></div><div data-testid="dup"><b>y</b></div>
    <form><input value="secret typed text"><textarea>draft</textarea></form>
    <p>${'long text '.repeat(50)}</p>
    <svg viewBox="0 0 10 10"><g><path d="M0 0h1"/><path d="M1 1h1"/></g><clipPath><rect width="1" height="1"/></clipPath><clipPath><rect/></clipPath></svg>
    <img alt="Logo" src="/logo.png"><video src="/v.mp4"></video>
    <a id="buy" role="button" aria-label="Buy plan" href="/checkout?token=abc#now" aria-disabled="true">Buy</a>
  </main></body></html>`;

function dom(url = 'https://example.com/pricing?plan=pro&feedback=on#top') {
  return new JSDOM(PAGE, { url }).window;
}

test('selector and xpath resolve back to the same element, for every element on the page (SVG too)', () => {
  const win = dom();
  const d = win.document;
  for (const el of d.querySelectorAll('body *')) {
    const sel = pf.getSelector(el);
    const found = d.querySelectorAll(sel);
    assert.equal(found.length, 1, `not unique: ${sel}`);
    assert.equal(found[0], el, `wrong element: ${sel}`);
    const xp = pf.getXPath(el);
    if (el.closest('svg')) continue; // jsdom's XPath has no local-name(); browsers do
    assert.equal(d.evaluate(xp, d, null, win.XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue, el, xp);
  }
  assert.equal(pf.getXPath(d.querySelectorAll('path')[1]),
    '/html[1]/body[1]/main[1]/*[local-name()="svg"][1]/*[local-name()="g"][1]/*[local-name()="path"][2]');
  assert.match(pf.getSelector(d.querySelector('clipPath rect')), /clipPath:nth-of-type\(1\) > rect/);
});

test('selector prefers ids and test attributes, and escapes odd ids', () => {
  const win = dom();
  const d = win.document;
  assert.equal(pf.getSelector(d.querySelector('[data-testid="plans"]')), '[data-testid="plans"]');
  assert.match(pf.getSelector(d.querySelector('h1')), /^\[id="1 weird \\"id"\]$/);
  // a duplicated test id is not used as an anchor
  assert.doesNotMatch(pf.getSelector(d.querySelectorAll('[data-testid="dup"] b')[1]), /^\[data-testid="dup"\]$/);
});

test('payload drops the activation param, keeps the rest, and never reads form values', () => {
  const win = dom();
  const input = win.document.querySelector('input');
  const p = pf.buildPayload(win, input, '  button too small  ');
  assert.equal(p.comment, 'button too small');
  assert.equal(p.url, 'https://example.com/pricing#top', 'query string dropped by default');
  assert.equal(pf.buildPayload(win, input, 'x', { fullUrl: true }).url, 'https://example.com/pricing?plan=pro#top');
  assert.equal(p.title, 'Shop');
  assert.equal(p.element.tag, 'input');
  assert.equal(p.element.text, '');
  assert.equal(pf.buildPayload(win, win.document.querySelector('textarea'), 'x').element.text, '');
  assert.ok(!JSON.stringify(p).includes('secret typed text'));
  for (const k of ['selector', 'viewport', 'userAgent', 'createdAt']) assert.ok(k in p, k);
});

test('payload clips element text and comment', () => {
  const win = dom();
  const p = pf.buildPayload(win, win.document.querySelector('main > p'), 'y'.repeat(6000));
  assert.equal(p.element.text.length, 200);
  assert.equal(p.comment.length, 5000);
});

test('mailto link is fully encoded', () => {
  const win = dom();
  const p = pf.buildPayload(win, win.document.querySelector('li'), 'a&b=c?\nnext line');
  const href = pf.mailtoHref('team@example.com', p);
  assert.ok(href.startsWith('mailto:team@example.com?subject=Feedback%3A%20Shop&body='));
  const body = decodeURIComponent(href.split('&body=')[1]);
  assert.ok(body.startsWith('a&b=c?\nnext line'));
  assert.ok(body.includes(p.selector));
  assert.equal(href.split('&').length, 2, 'user text must not add query params');
});

test('?feedback=on turns it on and remembers, ?feedback=off forgets', () => {
  const store = new Map();
  const ls = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const at = (search) => ({ location: { search }, localStorage: ls });
  assert.equal(pf.isEnabled(at('')), false);
  assert.equal(pf.isEnabled(at('?feedback=on')), true);
  assert.equal(pf.isEnabled(at('')), true);
  assert.equal(pf.isEnabled(at('?feedback=off')), false);
  assert.equal(pf.isEnabled(at('')), false);
  assert.equal(pf.isEnabled(at(''), true), true);
  const blocked = { location: { search: '?feedback=on' }, get localStorage() { throw new Error('blocked'); } };
  assert.equal(pf.isEnabled(blocked), true);
});

test('only static markup goes through innerHTML', () => {
  const src = readFileSync(new URL('../lapizito-nitpik.js', import.meta.url), 'utf8');
  const uses = src.match(/innerHTML\s*=\s*[^;]+/g);
  for (const u of uses) assert.match(u, /innerHTML\s*=\s*(TEMPLATE|on \? CROSS : PENCIL|PENCIL)$/, u);
});

test('send: callback first, then webhook, then error', async () => {
  let got;
  await pf.send({}, { onSubmit: (p) => { got = p; } }, { comment: 'x' });
  assert.equal(got.comment, 'x');
  const calls = [];
  const win = { fetch: async (url, opts) => { calls.push([url, opts]); return { ok: false, status: 500 }; } };
  await assert.rejects(pf.send(win, { webhook: 'https://hooks.example.com/f' }, { comment: 'x' }), /HTTP 500/);
  assert.equal(calls[0][1].headers['content-type'], 'application/json');
  await assert.rejects(pf.send(win, {}, {}), /No destination/);
});

function withShadow(win) {
  const d = win.document;
  const host = d.createElement('my-card');
  d.querySelector('main').append(host);
  const sr = host.attachShadow({ mode: 'open' });
  sr.innerHTML = '<div><button>A</button></div><div><span><button>B</button></span></div>';
  const inner = sr.querySelectorAll('button')[1];
  const nested = sr.querySelector('span').attachShadow({ mode: 'open' });
  nested.innerHTML = '<i>deep</i>';
  return { host, sr, inner, deep: nested.querySelector('i') };
}

test('shadow DOM: selector chain host >> inside, and it resolves back', () => {
  const win = dom();
  const d = win.document;
  const { inner, deep } = withShadow(win);
  const p = pf.buildPayload(win, inner, 'x');
  assert.equal(p.selector, 'my-card >> span > button');
  assert.equal(pf.findElement(d, p.selector), inner);
  assert.equal(p.xpath.split(' >> ').length, 2);
  const deepSel = pf.buildPayload(win, deep, 'x').selector;
  assert.equal(deepSel.split(' >> ').length, 3, deepSel);
  assert.equal(pf.findElement(d, deepSel), deep);
});

test('same-origin iframe: selector chain enters the frame', () => {
  const win = dom();
  const d = win.document;
  const f = d.createElement('iframe');
  d.querySelector('nav').append(f);
  f.contentDocument.body.innerHTML = '<p>a</p><p><b>x</b></p>';
  const b = f.contentDocument.querySelector('b');
  const p = pf.buildPayload(win, b, 'x');
  assert.equal(p.selector, 'iframe >> b');
  assert.equal(pf.findElement(d, p.selector), b);
  assert.equal(p.element.tag, 'b');
  f.contentDocument.body.innerHTML += '<b>y</b>';
  const p2 = pf.buildPayload(win, f.contentDocument.querySelectorAll('b')[1], 'x');
  assert.equal(p2.selector, 'iframe >> body > b');
  assert.equal(p2.xpath, '/html[1]/body[1]/nav[1]/iframe[1] >> /html[1]/body[1]/b[1]');
  assert.equal(pf.findElement(d, p2.selector), f.contentDocument.querySelectorAll('b')[1]);
});

test('pointStack: sees what is under an overlay, enters shadow roots, skips our widget', () => {
  const win = dom();
  const d = win.document;
  const overlay = d.createElement('div');
  const widget = d.createElement('div');
  d.body.append(overlay, widget);
  const btn = d.querySelector('#buy');
  const main = d.querySelector('main');
  d.elementsFromPoint = () => [widget, overlay, btn, main, d.body, d.documentElement];
  const s = pf.pointStack(d, 50, 50, widget);
  assert.deepEqual(s, [overlay, btn, main, d.body, d.documentElement]);

  const { host, sr, inner } = withShadow(win);
  d.elementsFromPoint = () => [host, main, d.body, d.documentElement];
  // a shadow root's elementsFromPoint also lists outer elements: they must not be duplicated
  sr.elementsFromPoint = () => [inner, inner.parentElement, host, main, d.body];
  assert.deepEqual(pf.pointStack(d, 1, 1, null), [inner, inner.parentElement, host, main, d.body, d.documentElement]);
});

test('pointStack: adds children with pointer-events:none under the pointer (e.g. an icon)', () => {
  const win = dom();
  const d = win.document;
  const btn = d.querySelector('#buy');
  btn.innerHTML = 'Buy <svg style="pointer-events:none"><path d="M0 0"/></svg>';
  const svg = btn.querySelector('svg');
  const box = (x, y, w, h) => () => ({ left: x, top: y, width: w, height: h });
  btn.getBoundingClientRect = box(0, 0, 100, 40);
  svg.getBoundingClientRect = box(40, 10, 20, 20);
  d.elementsFromPoint = () => [btn, d.body, d.documentElement];
  assert.deepEqual(pf.pointStack(d, 50, 20, null), [svg, btn, d.body, d.documentElement]);
  assert.deepEqual(pf.pointStack(d, 5, 5, null), [btn, d.body, d.documentElement]);
});

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  androidTablet: 'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  androidPhone: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86',
};
const fake = (userAgent, { touch = 0, w = 1440, h = 900, coarse = false, uad } = {}) => ({
  navigator: { userAgent, maxTouchPoints: touch, userAgentData: uad },
  screen: { width: w, height: h },
  matchMedia: (q) => ({ matches: q === '(pointer: coarse)' && coarse }),
});

test('device detection from the user-agent string', () => {
  assert.deepEqual(pf.deviceInfo(fake(UA.iphone, { touch: 5, w: 390, h: 844, coarse: true })),
    { type: 'mobile', os: 'iOS', osVersion: '18.1', browser: 'Safari', browserVersion: '18.1', model: 'iPhone', touch: true });
  assert.deepEqual(pf.deviceInfo(fake(UA.androidTablet, { touch: 10, w: 800, h: 1280, coarse: true })),
    { type: 'tablet', os: 'Android', osVersion: '13', browser: 'Chrome', browserVersion: '131.0.0.0', model: 'SM-X710', touch: true });
  const phone = pf.deviceInfo(fake(UA.androidPhone, { touch: 5, w: 412, h: 915, coarse: true }));
  assert.equal(phone.type, 'mobile');
  assert.equal(phone.model, '', 'reduced UA "K" is not a model');
  assert.deepEqual(pf.deviceInfo(fake(UA.mac)),
    { type: 'desktop', os: 'macOS', osVersion: '10.15.7', browser: 'Safari', browserVersion: '18.2', model: '', touch: false });
  assert.deepEqual(pf.deviceInfo(fake(UA.windows)),
    { type: 'desktop', os: 'Windows', osVersion: '10.0', browser: 'Firefox', browserVersion: '133.0', model: '', touch: false });
  assert.equal(pf.deviceInfo(fake(UA.edge)).browser, 'Edge');
  // iPadOS asks for the desktop site and claims to be a Mac; touch gives it away
  const ipad = pf.deviceInfo(fake(UA.mac, { touch: 5, w: 820, h: 1180, coarse: true }));
  assert.equal(ipad.type, 'tablet');
  assert.equal(ipad.os, 'iPadOS');
});

test('device detection prefers userAgentData and its high-entropy hints', () => {
  const uad = { mobile: false, platform: 'Windows', brands: [{ brand: 'Not_A Brand', version: '8' }, { brand: 'Chromium', version: '131' }, { brand: 'Google Chrome', version: '131' }] };
  const hints = { platformVersion: '15.0.0', fullVersionList: [{ brand: 'Google Chrome', version: '131.0.6778.86' }], model: '' };
  const d = pf.deviceInfo(fake(UA.edge.replace(/ Edg.*/, ''), { uad }), hints);
  assert.deepEqual(d, { type: 'desktop', os: 'Windows', osVersion: '11', browser: 'Chrome', browserVersion: '131.0.6778.86', model: '', touch: false });
  const android = { mobile: true, platform: 'Android', brands: [{ brand: 'Google Chrome', version: '131' }] };
  const p = pf.deviceInfo(fake(UA.androidPhone, { uad: android, touch: 5 }), { model: 'Pixel 8', platformVersion: '15.0.0' });
  assert.equal(p.type, 'mobile');
  assert.equal(p.model, 'Pixel 8');
  assert.equal(p.osVersion, '15.0.0');
});

test('trackErrors keeps the last 5 errors, message and file only', () => {
  const win = dom();
  const list = pf.trackErrors(win);
  for (let i = 1; i <= 6; i++) {
    win.dispatchEvent(new win.ErrorEvent('error', { message: 'boom ' + i, filename: 'https://example.com/app.js?v=' + i + '&user=x', lineno: i, colno: 2 }));
  }
  const rej = new win.Event('unhandledrejection');
  rej.reason = new Error('rejected');
  win.dispatchEvent(rej);
  assert.equal(list.length, 5);
  assert.deepEqual(list[0], { message: 'boom 3', source: 'https://example.com/app.js' });
  assert.deepEqual(list[4], { message: 'rejected', source: 'unhandledrejection' });
});

test('holdHover copies :hover rules so a frozen menu stays open', () => {
  const win = dom();
  const d = win.document;
  const st = d.createElement('style');
  st.textContent = '.menu:hover .sub{display:block} @media (min-width:1px){li:hover>ul{display:block}}';
  d.head.append(st);
  pf.holdHover(d, true);
  const css = [...st.sheet.cssRules].map((r) => r.cssText).join(' ');
  assert.match(css, /\.menu\[data-pf-hover\] \.sub/);
  assert.match(css, /li\[data-pf-hover\] ?> ?ul/);
  pf.holdHover(d, false);
  assert.equal(d.querySelectorAll('[data-pf-hover]').length, 0);
});

test('full payload: every documented field, the right types, nothing typed by the visitor', () => {
  const win = dom();
  win.matchMedia = (q) => ({ matches: q === '(prefers-color-scheme: dark)' });
  const errors = [{ message: 'x is undefined', source: 'https://example.com/app.js:1:2' }];
  const p = pf.buildPayload(win, win.document.querySelector('#buy'), 'Price missing', { errors });
  assert.deepEqual(Object.keys(p).sort(), ['colorScheme', 'comment', 'createdAt', 'device', 'element', 'errors', 'language',
    'online', 'orientation', 'reducedMotion', 'screen', 'scroll', 'selector', 'timezone', 'title', 'url', 'userAgent', 'viewport', 'xpath'].sort());
  assert.deepEqual(Object.keys(p.element).sort(), ['alt', 'disabled', 'href', 'id', 'label', 'rect', 'role', 'summary', 'tag', 'text'].sort());
  assert.equal(p.selector, '#buy');
  assert.equal(p.xpath, '/html[1]/body[1]/main[1]/a[1]');
  assert.equal(p.element.href, 'https://example.com/checkout#now', 'link query dropped too');
  assert.equal(p.element.disabled, true);
  assert.equal(p.element.summary, 'a#buy role=button aria-label="Buy plan" "Buy" -> https://example.com/checkout#now (disabled)');
  assert.equal(p.colorScheme, 'dark');
  assert.equal(p.reducedMotion, false);
  assert.ok(['portrait', 'landscape'].includes(p.orientation));
  assert.equal(typeof p.timezone, 'string');
  assert.deepEqual(p.scroll, { x: 0, y: 0 });
  assert.equal(p.online, true);
  assert.deepEqual(p.errors, errors);
  assert.ok(['mobile', 'tablet', 'desktop'].includes(p.device.type));
  assert.ok(!('errors' in JSON.parse(JSON.stringify(pf.buildPayload(win, win.document.body, 'x')))), 'no errors key when not captured');
  const img = pf.buildPayload(win, win.document.querySelector('img'), 'x').element;
  assert.equal(img.alt, 'Logo');
  assert.match(img.summary, /^img alt="Logo"/);
});

test('lapizito-nitpik.min.js is rebuilt from the source and stays under 8 KB gzipped', async () => {
  const { minify } = await import('terser');
  const { gzipSync } = await import('node:zlib');
  const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const built = await minify(read('lapizito-nitpik.js'), { compress: true, mangle: true, format: { comments: /^!/, ascii_only: true } });
  const min = read('lapizito-nitpik.min.js');
  assert.equal(min.trimEnd(), built.code, 'stale: run npm run build');
  assert.ok(gzipSync(min, { level: 9 }).length < 8192, 'too big');
  assert.deepEqual(Object.keys(require('../lapizito-nitpik.min.js')), Object.keys(pf));
});
