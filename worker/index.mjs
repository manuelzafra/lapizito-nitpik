// Cloudflare Worker: receives pencil-feedback payloads and opens a GitHub issue.
// The GitHub token lives only here (as a Worker secret), never in the browser.
//
// Settings (wrangler.toml [vars] or the dashboard):
//   GITHUB_REPO      "owner/repo" that receives the issues
//   ALLOWED_ORIGINS  comma-separated origins allowed to post, e.g. "https://example.com"
//   GITHUB_LABELS    optional, comma-separated labels, e.g. "feedback"
// Secret:
//   GITHUB_TOKEN     fine-grained token with "Issues: read and write" on that one repo
//                    (npx wrangler secret put GITHUB_TOKEN)

const MAX_BODY = 20000;

// Wrap untrusted text in a code fence longer than any backtick run inside it,
// so it can't break out, render markdown, or @mention people.
export function fence(value) {
  const s = String(value ?? '');
  const longest = Math.max(2, ...(s.match(/`+/g) || []).map((m) => m.length));
  const f = '`'.repeat(longest + 1);
  return `${f}\n${s}\n${f}`;
}

const clip = (v, n) => String(v ?? '').slice(0, n);

export function buildIssue(p) {
  if (!p || typeof p.comment !== 'string' || !p.comment.trim()) return null;
  const comment = clip(p.comment.trim(), 5000);
  const v = p.viewport || {};
  const el = p.element || {};
  const d = p.device || {};
  const device = [d.type, d.os, d.osVersion, d.browser, d.browserVersion, d.model].filter(Boolean).map((x) => clip(x, 60)).join(' ');
  const errors = Array.isArray(p.errors) ? p.errors.slice(0, 5).map((e) => clip(e && e.message, 300) + ' @ ' + clip(e && e.source, 300)) : [];
  return {
    title: 'Feedback: ' + clip(comment.replace(/\s+/g, ' '), 80),
    body: [
      '**Comment**', fence(comment),
      '**Page**', fence(clip(p.url, 2000)),
      '**Element**', fence([clip(el.summary, 600) || clip(el.text, 200), clip(p.selector, 1000), clip(p.xpath, 1000)].filter(Boolean).join('\n')),
      '**Viewport**', fence(`${Number(v.width) || 0}x${Number(v.height) || 0} @${Number(v.dpr) || 1}x`),
      ...(device ? ['**Device**', fence(device)] : []),
      ...(errors.length ? ['**Recent JS errors**', fence(errors.join('\n'))] : []),
      '**Browser**', fence(clip(p.userAgent, 300)),
      '**Sent at**', fence(clip(p.createdAt, 40)),
    ].join('\n\n'),
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'content-type': 'application/json' } });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = ok
      ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' }
      : { vary: 'origin' };

    if (request.method === 'OPTIONS') return new Response(null, { status: ok ? 204 : 403, headers: cors });
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, cors);
    // Origin stops other websites, not scripts. Add a Cloudflare rate-limiting rule for real abuse.
    if (!ok) return json({ error: 'origin not allowed' }, 403, cors);

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: 'payload too large' }, 413, cors);
    let payload;
    try { payload = JSON.parse(raw); } catch { return json({ error: 'invalid json' }, 400, cors); }
    const issue = buildIssue(payload);
    if (!issue) return json({ error: 'comment is required' }, 400, cors);

    const labels = (env.GITHUB_LABELS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/issues`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'pencil-feedback-worker',
        'content-type': 'application/json',
      },
      body: JSON.stringify(labels.length ? { ...issue, labels } : issue),
    });
    if (!res.ok) return json({ error: `github responded ${res.status}` }, 502, cors);
    const created = await res.json();
    return json({ ok: true, issue: created.number }, 201, cors);
  },
};
