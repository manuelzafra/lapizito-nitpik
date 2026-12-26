import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { fence, buildIssue } from '../worker/index.mjs';

test('fence cannot be broken out of', () => {
  const evil = 'hi ``` @someone **bold** ```` end';
  const f = fence(evil);
  const marker = f.split('\n')[0];
  assert.equal(marker, '`````');
  assert.ok(f.endsWith('\n' + marker));
  assert.equal(f.split(marker).length, 3, 'marker appears only at start and end');
});

test('buildIssue rejects empty comments and keeps user text fenced', () => {
  assert.equal(buildIssue(null), null);
  assert.equal(buildIssue({ comment: '   ' }), null);
  const i = buildIssue({ comment: '@team <img src=x onerror=alert(1)>', url: 'https://example.com/', selector: 'h1', viewport: { width: 390, height: 844, dpr: 3 } });
  assert.ok(i.title.startsWith('Feedback: @team'));
  assert.ok(i.body.includes('```\n@team <img src=x onerror=alert(1)>\n```'));
  assert.ok(i.body.includes('390x844 @3x'));
  assert.ok(!i.body.includes('**Device**'), 'old payloads still work');
});

test('buildIssue shows device, element summary and recent errors, fenced', () => {
  const i = buildIssue({
    comment: 'x', selector: 'my-card >> button', xpath: '/html[1]/body[1]/my-card[1] >> /button[1]',
    element: { summary: 'button "Buy"' },
    device: { type: 'mobile', os: 'iOS', osVersion: '18.1', browser: 'Safari', browserVersion: '18.1', model: 'iPhone' },
    errors: [{ message: 'x is ```undefined', source: 'https://example.com/app.js:1:2' }],
  });
  assert.ok(i.body.includes('button "Buy"\nmy-card >> button\n/html[1]'));
  assert.ok(i.body.includes('```\nmobile iOS 18.1 Safari 18.1 iPhone\n```'));
  assert.ok(i.body.includes('**Recent JS errors**\n\n````\nx is ```undefined @ https://example.com/app.js:1:2\n````'));
});

const env = { GITHUB_REPO: 'o/r', GITHUB_TOKEN: 't', ALLOWED_ORIGINS: 'https://example.com' };
const req = (body, origin = 'https://example.com', method = 'POST') =>
  new Request('https://w.example/', { method, headers: { origin, 'content-type': 'application/json' }, body });

test('worker refuses unknown origins and bad payloads before calling GitHub', async () => {
  const real = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('{}'); };
  try {
    assert.equal((await worker.fetch(req('{"comment":"x"}', 'https://evil.example'), env)).status, 403);
    assert.equal((await worker.fetch(req('not json'), env)).status, 400);
    assert.equal((await worker.fetch(req('{"comment":""}'), env)).status, 400);
    assert.equal((await worker.fetch(req('x'.repeat(30000)), env)).status, 413);
    assert.equal(called, false);
  } finally { globalThis.fetch = real; }
});

test('worker creates the issue with the server-side token', async () => {
  const real = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, opts) => { sent = { url, opts }; return new Response('{"number":7}', { status: 201 }); };
  try {
    const res = await worker.fetch(req('{"comment":"broken button"}'), env);
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { ok: true, issue: 7 });
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://example.com');
    assert.equal(sent.url, 'https://api.github.com/repos/o/r/issues');
    assert.equal(sent.opts.headers.authorization, 'Bearer t');
  } finally { globalThis.fetch = real; }
});
