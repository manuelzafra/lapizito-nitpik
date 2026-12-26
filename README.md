# pencil-feedback

Point at any element of your website, write a comment, send it somewhere **you** own.

A small pencil button sits in the corner. Press it, click (or Tab to) the thing that looks wrong, type what's wrong, send. You get the comment plus the page, the element and the screen size — no screenshots to crop, no "which button do you mean?".

- One file, no dependencies, no framework: ~13 KB, ~5 KB gzipped.
- No account, no backend of ours: send to your own webhook, a GitHub issue, or an email.
- Hidden by default. It only appears for people who open your page with `?feedback=on`.
- Works with mouse, touch and keyboard. Its styles live in a Shadow DOM, so your CSS can't break it and it can't break yours.

Try it: open `index.html` from this folder in your browser and add `?feedback=on` to the address (there's a link on the page). The demo prints what would be sent instead of sending it.

## Install in 1 minute

Copy `pencil-feedback.js` next to your pages and add one tag before `</body>`:

```html
<script src="/pencil-feedback.js" data-webhook="https://your-endpoint.example.com/feedback" defer></script>
```

Then send reviewers this link: `https://your-site.example.com/any-page?feedback=on`. The choice is remembered in their browser; `?feedback=off` hides it again.

## Where feedback goes

Pick one. If you set several, the first one in this list wins.

| Option | How | Notes |
|---|---|---|
| Your own code | `window.PencilFeedback = { onSubmit(payload) { … } }` before the script | Send it to Slack, your API, a spreadsheet, anything. Return a promise to show errors. |
| Webhook | `data-webhook="https://…"` | `POST` with `Content-Type: application/json`. If it's on another domain it must answer CORS (allow your origin, `POST`, header `content-type`). |
| GitHub issue | `data-webhook` pointing at the Worker in [`worker/`](worker/) | The GitHub token stays on the server. See below. |
| Email | `data-email="team@example.com"` | Last resort: opens the reviewer's mail app with everything pre-filled. Needs a mail app; long text may be cut by some clients. |

All options:

| Attribute | `window.PencilFeedback` key | Default | |
|---|---|---|---|
| `data-webhook` | `webhook` | — | URL that receives the JSON |
| `data-email` | `email` | — | Inbox for the mailto fallback |
| `data-enabled="true"` | `enabled: true` | off | Show without `?feedback=on` (e.g. on localhost) |
| — | `onSubmit(payload)` | — | Your own handler |

### GitHub issues (Cloudflare Worker)

Never put a GitHub token in a web page. The Worker in `worker/` holds it and creates the issue:

1. Create a fine-grained GitHub token with **Issues: read and write** on just the target repo.
2. In `worker/wrangler.toml` set `GITHUB_REPO` (`owner/repo`) and `ALLOWED_ORIGINS` (your site, e.g. `https://example.com`).
3. `cd worker && npx wrangler secret put GITHUB_TOKEN && npx wrangler deploy`
4. Use the Worker URL as `data-webhook`.

The Worker accepts only your origins, caps the size, and puts everything the visitor wrote inside code blocks so it can't render markdown or @mention people. Checking the `Origin` header stops other websites, not scripts: add a Cloudflare rate-limiting rule if the link is public.

### Astro

Copy `pencil-feedback.js` to `public/` and `PencilFeedback.astro` to `src/components/`, then in your layout:

```astro
---
import PencilFeedback from '../components/PencilFeedback.astro';
---
<PencilFeedback webhook="https://your-endpoint.example.com/feedback" />
```

In `astro dev` it shows without `?feedback=on` (turn that off with `enabledInDev={false}`).

## What gets sent

```json
{
  "comment": "Price missing",
  "url": "https://example.com/pricing#plans",
  "title": "Acme Lamps",
  "selector": "div:nth-of-type(1) > h2",
  "element": {
    "tag": "h2",
    "text": "Basic",
    "rect": { "x": 16, "y": 310, "width": 228, "height": 32 }
  },
  "viewport": { "width": 390, "height": 844, "dpr": 3 },
  "userAgent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) …",
  "createdAt": "2026-12-27T10:15:00.000Z"
}
```

`selector` is a CSS selector that matches exactly that element on the page as it was (`document.querySelector(selector)` finds it). It prefers `id` and `data-testid` / `data-test` / `data-cy` / `data-feedback-id`, and skips class names because build tools often rename them. Add `data-feedback-id="…"` to important elements if you want selectors that survive redesigns.

## Privacy

What it collects, only when someone presses Send:

- the comment they wrote (max 5,000 characters);
- the page address (with `?feedback=on` removed) and page title;
- the clicked element: its CSS selector, tag name, the first 200 characters of its visible text, and its position on screen;
- the window size, pixel density and browser user-agent string;
- the time.

What it does **not** collect: no cookies, no IP address on our side (there is no "our side"), no screenshots, no keystrokes, nothing before Send, and never what someone typed into a form field (`input`, `textarea`, `select` and editable areas send no text). The only thing it stores in the browser is one `localStorage` key (`pencil-feedback`) to remember that feedback mode is on.

Your destination receives the data, so your own privacy policy applies to it. If your page addresses can contain personal data (e.g. tokens or emails in the query string), they will be in `url`.

## Security notes

- Everything the page or the visitor provides is inserted as text, never as HTML.
- No secrets in the browser: tokens belong in your webhook or the Worker.
- While feedback mode is on, clicks on the page are intercepted so a link isn't followed when you point at it. Esc leaves the mode.

## Development

```sh
npm install   # only jsdom, for tests
npm test
```

## License

MIT
