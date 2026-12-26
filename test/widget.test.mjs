import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const pf = require('../pencil-feedback.js');

const PAGE = `<!doctype html><html><head><title>Shop</title></head><body>
  <nav><a href="/">Home</a><a href="/a">A</a><a href="/b">B</a></nav>
  <main>
    <h1 id="1 weird &quot;id">Title</h1>
    <section data-testid="plans"><div class="x1"><p>One</p><p>Two</p></div><div class="x1"><p>Three</p></div></section>
    <ul><li>a</li><li>b <span>inner</span></li><li>c</li></ul>
    <div data-testid="dup"><b>x</b></div><div data-testid="dup"><b>y</b></div>
    <form><input value="secret typed text"><textarea>draft</textarea></form>
    <p>${'long text '.repeat(50)}</p>
  </main></body></html>`;

function dom(url = 'https://example.com/pricing?plan=pro&feedback=on#top') {
  return new JSDOM(PAGE, { url }).window;
}

test('selector resolves back to the same element, for every element on the page', () => {
  const win = dom();
  for (const el of win.document.querySelectorAll('body *')) {
    const sel = pf.getSelector(el);
    const found = win.document.querySelectorAll(sel);
    assert.equal(found.length, 1, `not unique: ${sel}`);
    assert.equal(found[0], el, `wrong element: ${sel}`);
  }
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
  assert.equal(p.url, 'https://example.com/pricing?plan=pro#top');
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
  const src = readFileSync(new URL('../pencil-feedback.js', import.meta.url), 'utf8');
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
