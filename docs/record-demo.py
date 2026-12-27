"""Records docs/demo.mp4, docs/demo.gif (desktop) and docs/demo-movil.gif (mobile)
on real public sites. Nothing on those sites changes: the widget is injected at runtime
and the webhook is a fake host answered by Playwright, so no feedback leaves the machine.

Run: python3 docs/record-demo.py   (needs playwright for Python, ffmpeg, gifsicle)
"""
import re, json, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

DOCS = Path(__file__).parent
CDN = "https://cdn.jsdelivr.net/gh/manuelzafra/lapizito-nitpik@1/lapizito-nitpik.min.js"
HOOK = "https://feedback.mock.invalid/feedback"

# name, url, cookie button, scroll anchor (heading text), regex the card must contain, comment
SITES = [
    ("brandsbeats", "https://brandsbeats.com", "Solo necesarias|Only necessary|Rejeitar|Solo esenciales", "categor", r"\S",
     "Make this intro line a bit larger."),
    ("livink", "https://livinkcoworking.com", "Only necessary", "Start with what you need", r"€\s*\d|\d\s*€",
     "Add 'phone booths included' to the day pass."),
    ("movement", "https://muvemaentkultura.com", "Rechazar", "Precios, horarios", r"€",
     "Move the price closer to the sign-up button."),
]

CARD_JS = """([head, rx]) => {
  const h = [...document.querySelectorAll('h2,h3')].find(e => e.innerText.toLowerCase().includes(head.toLowerCase()));
  const sec = h.closest('section') || h.parentElement.parentElement;
  const re = new RegExp(rx);
  const leaf = [...sec.querySelectorAll('*')].filter(e => e.children.length === 0 && re.test(e.innerText) && e.getBoundingClientRect().top > h.getBoundingClientRect().top)[0];
  let el = leaf;
  while (el.parentElement && el.parentElement !== sec) {
    const r = el.getBoundingClientRect();
    if (r.width > 220 && r.height > 120) break;
    el = el.parentElement;
  }
  return el;
}"""

PANEL_JS = """(p) => {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#0f1115;color:#e8e8e8;display:flex;align-items:center;justify-content:center;font:20px/1.5 ui-monospace,Menlo,monospace';
  const rows = [['comment', p.comment], ['page', p.url], ['element', p.element.summary], ['selector', p.selector],
    ['device', [p.device.type, p.device.os, p.device.browser].filter(Boolean).join(' / ').replace('HeadlessChrome', 'Chrome')], ['viewport', p.viewport.width + 'x' + p.viewport.height],
    ['errors', p.errors && p.errors.length ? p.errors.join(' | ') : 'none captured']];
  d.innerHTML = '<div style="max-width:1100px;padding:24px"><div style="color:#4ade80;font:700 30px system-ui;margin-bottom:18px">What the developer receives, automatically</div>' +
    rows.map(r => '<div style="margin:6px 0"><span style="color:#8aa;display:inline-block;width:130px">' + r[0] + '</span>' +
    String(r[1]).replace(/[<&]/g, c => c === '<' ? '&lt;' : '&amp;').slice(0, 110) + '</div>').join('') +
    '<div style="margin-top:22px;color:#8aa;font:16px system-ui">lapizito-nitpik, free and open source: github.com/manuelzafra/lapizito-nitpik</div></div>';
  document.body.appendChild(d);
}"""


def run(pw, mobile, outdir):
    br = pw.chromium.launch()
    vp = {"width": 412, "height": 915} if mobile else {"width": 1280, "height": 720}
    ctx = br.new_context(viewport=vp, record_video_dir=str(outdir), record_video_size=vp,
                         is_mobile=mobile, has_touch=mobile, bypass_csp=True, device_scale_factor=1,
                         user_agent=("Mozilla/5.0 (Linux; Android 15; Pixel 8a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" if mobile else "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"),
                         locale="en-US")
    bodies = []

    def hook(route):
        h = {"access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST"}
        if route.request.method == "POST":
            bodies.append(json.loads(route.request.post_data))
        route.fulfill(status=200, headers=h, body="ok")
    ctx.route(HOOK, hook)
    page = ctx.new_page()
    t0 = time.time()
    segs = []
    sites = [SITES[1]] if mobile else SITES
    for name, url, cookie, head, rx, comment in sites:
        print("site", name, round(time.time()-t0), flush=True)
        page.goto(url, wait_until="networkidle", timeout=60000)
        try:
            page.get_by_role("button", name=re.compile(cookie, re.I)).first.click(timeout=12000)
        except Exception as e:
            print("COOKIE BANNER NOT FOUND on", name, e, file=sys.stderr)
        page.evaluate("""([src, hook]) => new Promise(r => { const s = document.createElement('script'); s.src = src;
            s.dataset.webhook = hook; s.dataset.enabled = 'true'; s.onload = r; s.onerror = r; document.head.appendChild(s); })""", [CDN, HOOK])
        print(" injected", flush=True)
        page.wait_for_selector("[data-lapizito-nitpik]", state="attached", timeout=15000)
        page.wait_for_timeout(800)
        start = time.time() - t0
        # target element
        if head:
            h = page.evaluate_handle(CARD_JS, [head, rx])
        else:
            h = page.locator("article:has(h3)").first.element_handle()
        h.as_element().evaluate("e => e.scrollIntoView({behavior:'smooth', block:'center'})")
        page.wait_for_timeout(1800)
        fab = page.locator("[data-lapizito-nitpik] .fab")
        if mobile:
            fab.tap()
        else:
            fab.hover(); page.wait_for_timeout(500); fab.click()
        page.wait_for_timeout(900)
        b = h.as_element().bounding_box()
        x, y = b["x"] + b["width"] / 2, b["y"] + min(b["height"] / 2, 120)
        if mobile:
            page.wait_for_timeout(600); page.touchscreen.tap(x, y)
        else:
            page.mouse.move(x, y, steps=30); page.wait_for_timeout(1300); page.mouse.click(x, y)
        page.wait_for_timeout(700)
        page.locator("[data-lapizito-nitpik] textarea").type(comment, delay=45)
        page.wait_for_timeout(900)
        page.locator("[data-lapizito-nitpik] .send").click()
        page.wait_for_timeout(2200)
        segs.append((start, time.time() - t0))
    if not mobile:
        p = bodies[-1]
        page.evaluate(PANEL_JS, p)
        page.wait_for_timeout(4500)
        segs.append((time.time() - t0 - 4.5, time.time() - t0))
    json.dump({"segs": segs, "bodies": bodies}, open(outdir / "meta.json", "w"))
    video = page.video.path()
    ctx.close(); br.close()
    return Path(video), segs


def ff(*a):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *map(str, a)], check=True)


def gif(src, dst, w, fps):
    pal = Path(tempfile.gettempdir()) / (dst.stem + "-pal.png")
    vf = f"fps={fps},scale={w}:-1:flags=lanczos"
    ff("-i", src, "-vf", vf + ",palettegen=max_colors=64", pal)
    ff("-i", src, "-i", pal, "-lavfi", vf + "[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4", dst)
    subprocess.run(["gifsicle", "-O3", "--lossy=130", "-b", str(dst)], check=True)


def main():
    with tempfile.TemporaryDirectory() as td, sync_playwright() as pw:
        td = Path(td)
        # desktop: cut loading time, join the segments, mp4 + gif
        v, segs = run(pw, False, td)
        parts = []
        for i, (a, b) in enumerate(segs):
            o = td / f"s{i}.mp4"
            ff("-i", v, "-ss", f"{a:.2f}", "-to", f"{b:.2f}", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-r", "25", "-pix_fmt", "yuv420p", o)
            parts.append(o)
        lst = td / "l.txt"; lst.write_text("".join(f"file '{p}'\n" for p in parts))
        ff("-f", "concat", "-safe", "0", "-i", lst, "-c:v", "libx264", "-preset", "slow", "-crf", "33", "-pix_fmt", "yuv420p", "-movflags", "+faststart", DOCS / "demo.mp4")
        gif(DOCS / "demo.mp4", DOCS / "demo.gif", 560, 6)
        # mobile
        mv, msegs = run(pw, True, td / "m") if (td / "m").mkdir() is None else (None, None)
        a, b = msegs[0]
        mo = td / "m.mp4"
        ff("-i", mv, "-ss", f"{a:.2f}", "-to", f"{b:.2f}", "-an", mo)
        gif(mo, DOCS / "demo-movil.gif", 270, 8)


main()
