# lapizito-nitpik

![lapizito-nitpik demo](docs/demo.gif)

On a real phone (Pixel 8a, Chrome):

<img src="docs/demo-movil.gif" alt="lapizito-nitpik on an Android phone" width="270">

[Watch the demo as MP4](docs/demo.mp4) (30 s)

Point at any element of your website, write a comment, send it somewhere **you** own.

A small pencil button sits in the corner. Press it, click (or Tab to) the thing that looks wrong, type what's wrong, send. You get the comment plus the page, the exact element and the device it was seen on — no screenshots to crop, no "which button do you mean?".

- One file, no dependencies, no framework: `lapizito-nitpik.min.js` is ~17 KB, ~7 KB gzipped (`lapizito-nitpik.js` is the readable source of the same thing).
- Reaches any element: inside web components (open Shadow DOM) and same-origin iframes, SVG parts, images, videos, disabled buttons, things under an overlay or with `pointer-events: none`, and hover-only menus.
- Says where it was seen: mobile, tablet or desktop, OS and browser with versions, screen, orientation, dark mode, language, time zone, and the last JavaScript errors on the page.
- No account, no backend of ours: send to your own webhook, a GitHub issue, or an email.
- Hidden by default. It only appears for people who open your page with `?feedback=on`.
- Works with mouse, touch and keyboard. Its styles live in a Shadow DOM, so your CSS can't break it and it can't break yours.

Try it: open `index.html` from this folder in your browser and add `?feedback=on` to the address (there's a link on the page). The demo prints what would be sent instead of sending it.

## Install in 1 minute

Copy `lapizito-nitpik.min.js` next to your pages and add one tag before `</body>`:

```html
<script src="/lapizito-nitpik.min.js" data-webhook="https://your-endpoint.example.com/feedback" defer></script>
```

Then send reviewers this link: `https://your-site.example.com/any-page?feedback=on`. The choice is remembered in their browser; `?feedback=off` hides it again.

## Install anywhere

No file to host: load it from the CDN. Replace the webhook with your endpoint (see "Where feedback goes").

**Plain HTML**, before `</body>`:

```html
<script src="https://cdn.jsdelivr.net/gh/manuelzafra/lapizito-nitpik@1/lapizito-nitpik.min.js" data-webhook="https://your-endpoint.example.com/feedback" defer></script>
```

**Shopify**: `layout/theme.liquid`, before `</body>`. It loads only with `?feedback=on` (remembered after that) or in the theme preview:

```liquid
{% if request.design_mode %}<script src="https://cdn.jsdelivr.net/gh/manuelzafra/lapizito-nitpik@1/lapizito-nitpik.min.js" data-webhook="https://your-endpoint.example.com/feedback" defer></script>{% else %}<script>if(/[?&]feedback=on/.test(location.search)||localStorage.getItem('lapizito-nitpik')){var s=document.createElement('script');s.src='https://cdn.jsdelivr.net/gh/manuelzafra/lapizito-nitpik@1/lapizito-nitpik.min.js';s.defer=true;s.dataset.webhook='https://your-endpoint.example.com/feedback';document.body.appendChild(s)}</script>{% endif %}
```

Shopify checkout pages don't allow custom scripts. If your store sets a CSP, allow `cdn.jsdelivr.net` in `script-src` and your endpoint in `connect-src`.

**WordPress**: a header/footer plugin (e.g. WPCode), footer section, or in a child theme's `functions.php`:

```php
add_action('wp_footer', function () { echo '<script src="https://cdn.jsdelivr.net/gh/manuelzafra/lapizito-nitpik@1/lapizito-nitpik.min.js" data-webhook="https://your-endpoint.example.com/feedback" defer></script>'; });
```

**Webflow**: Project settings, Custom code, Footer code: paste the plain HTML tag.

**Next.js** (`app/layout.tsx`):

```tsx
import Script from 'next/script';
<Script src="https://cdn.jsdelivr.net/gh/manuelzafra/lapizito-nitpik@1/lapizito-nitpik.min.js" data-webhook="https://your-endpoint.example.com/feedback" strategy="afterInteractive" />
```

**Astro**: the component below.

Everything shows only with `?feedback=on`, so visitors never see it.

## Where feedback goes

Pick one. If you set several, the first one in this list wins.

| Option | How | Notes |
|---|---|---|
| Your own code | `window.LapizitoNitpik = { onSubmit(payload) { … } }` before the script | Send it to Slack, your API, a spreadsheet, anything. Return a promise to show errors. |
| Webhook | `data-webhook="https://…"` | `POST` with `Content-Type: application/json`. If it's on another domain it must answer CORS (allow your origin, `POST`, header `content-type`). |
| GitHub issue | `data-webhook` pointing at the Worker in [`worker/`](worker/) | The GitHub token stays on the server. See below. |
| Email | `data-email="team@example.com"` | Last resort: opens the reviewer's mail app with everything pre-filled. Needs a mail app; long text may be cut by some clients. |

All options:

| Attribute | `window.LapizitoNitpik` key | Default | |
|---|---|---|---|
| `data-webhook` | `webhook` | — | URL that receives the JSON |
| `data-email` | `email` | — | Inbox for the mailto fallback |
| `data-enabled="true"` | `enabled: true` | off | Show without `?feedback=on` (e.g. on localhost) |
| `data-full-url="true"` | `fullUrl: true` | off | Keep the query string in `url` and link `href`s (only `?feedback=` is removed) |
| `data-capture-errors="false"` | `captureErrors: false` | on | Don't record the page's last 5 JavaScript errors |
| — | `onSubmit(payload)` | — | Your own handler |

## Pointing at things

| Action | Mouse / keyboard |
|---|---|
| Choose the highlighted element | click, tap, or Enter |
| Go to its parent, or to what is underneath an overlay | ↑ (or Alt + wheel up) |
| Go back towards the innermost element | ↓ (or Alt + wheel down) |
| Keep a hover menu open | open the menu with the mouse, press **F** (the pencil gets a blue ring), then press the pencil and pick the item. **F** again unfreezes. |
| Leave feedback mode | Esc |

The label above the highlight shows what is selected and its place in the stack under the pointer (e.g. `↑↓ 2/5`). Freezing stops the page from hearing the pointer leave, and copies the page's `:hover` CSS rules so CSS-only menus stay open too (rules inside shadow roots or in stylesheets from another domain can't be copied).

### GitHub issues (Cloudflare Worker)

Never put a GitHub token in a web page. The Worker in `worker/` holds it and creates the issue:

1. Create a fine-grained GitHub token with **Issues: read and write** on just the target repo.
2. In `worker/wrangler.toml` set `GITHUB_REPO` (`owner/repo`) and `ALLOWED_ORIGINS` (your site, e.g. `https://example.com`).
3. `cd worker && npx wrangler secret put GITHUB_TOKEN && npx wrangler deploy`
4. Use the Worker URL as `data-webhook`.

The Worker accepts only your origins, caps the size, and puts everything the visitor wrote inside code blocks so it can't render markdown or @mention people. Checking the `Origin` header stops other websites, not scripts: add a Cloudflare rate-limiting rule if the link is public.

### Astro

Copy `lapizito-nitpik.js` to `public/` and `LapizitoNitpik.astro` to `src/components/`, then in your layout:

```astro
---
import LapizitoNitpik from '../components/LapizitoNitpik.astro';
---
<LapizitoNitpik webhook="https://your-endpoint.example.com/feedback" />
```

In `astro dev` it shows without `?feedback=on` (turn that off with `enabledInDev={false}`). Pass `src="/lapizito-nitpik.min.js"` if you copied the minified file.

## What gets sent

```json
{
  "comment": "Price missing",
  "url": "https://example.com/pricing#plans",
  "title": "Acme Lamps",
  "selector": "plan-card >> div:nth-of-type(1) > h2",
  "xpath": "/html[1]/body[1]/main[1]/plan-card[1] >> /div[1]/h2[1]",
  "element": {
    "tag": "h2", "text": "Basic", "id": "", "role": "", "label": "", "alt": "", "href": "", "disabled": false,
    "summary": "h2 \"Basic\"",
    "rect": { "x": 16, "y": 310, "width": 228, "height": 32 }
  },
  "device": { "type": "mobile", "os": "iOS", "osVersion": "18.1", "browser": "Safari", "browserVersion": "18.1", "model": "iPhone", "touch": true },
  "screen": { "width": 390, "height": 844 },
  "viewport": { "width": 390, "height": 664, "dpr": 3 },
  "orientation": "portrait",
  "colorScheme": "dark",
  "reducedMotion": false,
  "language": "es-ES",
  "timezone": "Europe/Madrid",
  "scroll": { "x": 0, "y": 1210 },
  "online": true,
  "errors": [{ "message": "Cannot read properties of undefined (reading 'price')", "source": "https://example.com/app.js:120:7" }],
  "userAgent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) …",
  "createdAt": "2026-12-27T10:15:00.000Z"
}
```

| Field | What it is |
|---|---|
| `comment` | What the reviewer wrote (max 5,000 characters). |
| `url` | Page address **without its query string** (it often carries tokens or emails); the `#hash` is kept. `fullUrl: true` keeps the query. |
| `title` | The page title. |
| `selector` | CSS selector of the element. When it lives inside a web component or an iframe: one selector per level, joined by ` >> ` (host ` >> ` inside). See below. |
| `xpath` | Positional XPath, joined by ` >> ` the same way. Inside a shadow root it is relative to that root (XPath can't enter Shadow DOM). |
| `element.tag` | Tag name (`button`, `img`, `path`…). |
| `element.text` | First 200 characters of its visible text. Always empty for `input`, `textarea`, `select` and editable areas. |
| `element.id`, `role`, `label`, `alt` | Its `id`, `role`, `aria-label` and `alt` attributes. |
| `element.href` | Link target, absolute, without query string (unless `fullUrl`). |
| `element.disabled` | `true` for disabled controls or `aria-disabled="true"`. |
| `element.summary` | One readable line built from the above, e.g. `a#buy role=button "Buy" -> https://example.com/checkout`, so a person can find it without tools. |
| `element.rect` | Position and size in the window, in CSS pixels (iframe offsets included). |
| `device.type` | `mobile`, `tablet` or `desktop`, from the user-agent, touch points, `pointer: coarse` and screen size. |
| `device.os`, `osVersion`, `browser`, `browserVersion` | From `navigator.userAgentData` and its detailed hints when the browser has it, otherwise from the user-agent string. Safari and Firefox on a Mac always say 10.15.7: browsers froze that number. |
| `device.model` | Device model when the browser tells it (`iPhone`, `iPad`, Android model via `userAgentData`); often empty. |
| `device.touch` | Whether the screen accepts touch. |
| `screen` | Screen size in CSS pixels. |
| `viewport` | Window size and pixel density. |
| `orientation` | `portrait` or `landscape`. |
| `colorScheme`, `reducedMotion` | Dark or light mode, and whether reduced motion is on. |
| `language`, `timezone` | Browser language and time zone. |
| `scroll` | How far the page was scrolled. |
| `online` | Whether the browser thought it was online. |
| `errors` | The last 5 JavaScript errors of the page since it loaded: message and file only. Missing with `captureErrors: false`. |
| `userAgent` | The raw user-agent string. |
| `createdAt` | When it was sent, ISO 8601 in UTC. |

### Finding the element again

`selector` prefers `id` and `data-testid` / `data-test` / `data-cy` / `data-feedback-id`, and skips class names because build tools often rename them. Add `data-feedback-id="…"` to important elements if you want selectors that survive redesigns.

Without ` >> ` it is a plain selector: `document.querySelector(selector)`. With ` >> `, each part is looked up inside the previous element's shadow root or iframe:

```js
function findElement(doc, selector) {
  let root = doc, el = null;
  for (const part of selector.split(' >> ')) {
    if (el) root = el.shadowRoot || el.contentDocument;
    el = root && root.querySelector(part);
    if (!el) return null;
  }
  return el;
}
```

Closed shadow roots and cross-origin iframes can't be entered by any script: you get the host or the iframe itself.

## Privacy

What it collects, only when someone presses Send: exactly the fields in the table above.

What it does **not** collect: no cookies, no IP address on our side (there is no "our side"), no screenshots, no keystrokes, nothing before Send, never what someone typed into a form field (`input`, `textarea`, `select` and editable areas send no text), and no query strings unless you turn on `fullUrl`. Error messages come from the page's own code; if your code puts personal data into error messages, set `captureErrors: false`. The only thing it stores in the browser is one `localStorage` key (`lapizito-nitpik`) to remember that feedback mode is on.

Your destination receives the data, so your own privacy policy applies to it. Paths and the `#hash` stay in `url`; if your paths contain personal data, handle that at your destination.

## Security notes

- Everything the page or the visitor provides is inserted as text, never as HTML.
- No secrets in the browser: tokens belong in your webhook or the Worker.
- While feedback mode is on, clicks on the page are intercepted so a link isn't followed when you point at it. Esc leaves the mode.
- **F** is only listened to while the widget is shown, and never while someone is typing in a field.

## Development

```sh
npm install    # jsdom for tests, terser for the minified build
npm run build  # writes lapizito-nitpik.min.js: commit it with the source
npm test       # also fails if the minified file is stale or over 8 KB gzipped
```

## License

MIT
