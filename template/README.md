# Wallpaper gallery: developer guide

A static, build-time-generated gallery. No framework, no bundler. A Python script makes thumbnails and a data file; the
page in this folder (`template/`) is plain HTML/CSS/JS that renders that data.

```
repo/
├── static_wallpapers/  live_wallpapers/   # source images / videos (Git LFS)
├── generate_gallery.py                    # build script (thumbnails + data.js + copies template)
├── template/                              # <- this folder: the website
│   ├── index.html  style.css  app.js
│   └── README.md                          # (not copied to the site)
├── .github/workflows/*.yml                # CI: build and deploy to GitHub Pages
└── site/                                  # build output (gitignored)
```

## Quick start
```bash
pip install pillow                        # boto3 only for R2, ffmpeg only for video frames
python generate_gallery.py                # -> ./site  (thumbs/, data.js, copy of template/)
python -m http.server -d site 8000        # open http://localhost:8000
```
Edit `template/*`, rerun the script (it reuses existing thumbnails, so it's fast), refresh with a hard reload.
Options: `--out DIR`, `--branch NAME`, `--template DIR` (keep several designs), `--prune` (R2 only: delete unused thumbs).

## Data flow
1. **Script** scans `static_wallpapers/` and `live_wallpapers/` (`.jpg .jpeg .png .webp .gif .bmp`, videos `.mp4 .webm .mov`).
2. Makes a **480px WebP thumbnail** per file, named `<content-hash>w480-<W>x<H>.webp`. Unchanged files are reused; LFS
   pointers are hashed without downloading. Video preview frames need ffmpeg (a placeholder tile is used if missing).
   The build **fails** if any thumbnail fails, so a deployed grid never has broken thumbs.
3. Writes `site/data.js` (`window.WALLPAPERS = [...]`), copies `template/` next to it.
4. **CI** (GitHub Actions) keeps thumbnails in a `thumbs-cache` release asset between runs and deploys `site/` to Pages.
   Optionally thumbnails live in a Cloudflare R2 bucket instead (`R2_*` env vars).
5. **Originals are not copied into the site.** `url` points at `media.githubusercontent.com` (Git LFS). Only LFS files work
   there, and LFS bandwidth quotas apply. The lightbox falls back to the thumbnail if an original fails.

## Data contract (`window.WALLPAPERS`)
```js
{ "name":"Bg151.JPG", "section":"static", "video":false,
  "url":"https://media.githubusercontent.com/media/<repo>/refs/heads/main/static_wallpapers/Bg151.JPG",
  "thumb":"thumbs/<hash>w480-1920x1080.webp", "width":1920, "height":1080 }
```
`section` is `static` | `live` (tabs). `video` switches the lightbox to `<video>` and shows the Live badge.
`width`/`height` are optional and drive tile shape (below). `thumb` may be a relative path or absolute URL.

## How the page boots (`app.js`)
1. `<head>` inline script sets `html.lite` on phones/data-saver (`?lite=1` / `?lite=0` overrides).
2. Deferred scripts run in order: GSAP (optional CDN), `data.js`, `app.js`.
3. `app.js` shuffles a copy of the list once (`pool`, Fisher-Yates, `crypto.getRandomValues`). Reload = new order; the
   Shuffle button reshuffles. Tabs and search filter `pool` and keep its order into `visible`.
4. `refresh()` rebuilds the grid from `visible` in batches of `SETTINGS.cardsPerBatch`; an `IntersectionObserver` on
   `#sentinel` adds more as you scroll.
5. Each card is an `<a href=url>` with a `.pic` div. A throttled queue downloads thumbnails near the viewport
   (`maxParallelLoads`, retries with backoff) and sets them as CSS backgrounds, then adds `.loaded` / `.done`.
6. Click is intercepted into the lightbox, which indexes into `visible` (prev/next, arrows, Esc, swipe).

**Tile shapes** come from `width/height` in `renderCard()`: ratio < 0.9 → `.tall` (2 rows), > 2.1 → `.wide` (2 cols),
every 9th landscape ≥ 1920px → `.big` (2×2). `setRow()` sets `--row` = column width / `--row-ratio` so spans line up.

## Contracts (break these and things stop working)
* **Ids in `index.html`:** `grid sentinel search count empty title shuffle to-top progress cursor lightbox lightbox-content
  lightbox-caption lightbox-open-link lightbox-prev lightbox-next lightbox-close`. Also a `.ambient` with two `<i>`, and `.tab`
  buttons with `data-tab` = `all|static|live` (optional `<b data-n="…">` for counts).
* **Classes `app.js` toggles:** `.pic.loaded` `.card.done` `.card.error` `.tall .wide .big` `#lightbox.open` `#lightbox .ready`
  `.to-top.show` `.ambient i.on` `#cursor.big` `body.has-cursor`. Style them, don't rename them.
* **Cards must stay links to `url`** with a `.pic[data-src]` child (right-click "Save link as" gets the original).
* **Script order:** `data.js` before `app.js`.

## Common tasks
| I want to… | Edit |
|------------|------|
| Change colours, tile size, gap, fonts | the single `:root` block in `style.css` |
| Change accent colour | `--accent` and `--accent-ink` (text on top of it) |
| More/fewer columns | `--card-min-width` |
| Change how often feature tiles appear | `index % 9` in `renderCard()` |
| Add a tab (e.g. "video") | button in `index.html` + filter in `refresh()` |
| Tune loading | `SETTINGS` at top of `app.js` |
| Change mobile behaviour | `.lite` block at the end of `style.css`, `LITE` checks in `app.js` |
| Bigger/sharper thumbnails | `THUMB_W` in `generate_gallery.py` (rebuilds all thumbs once) |

## Debugging
* Console prints `[gallery build N]` with the item count and first names. Changing names between reloads = shuffle works.
* Stale design after deploy? Bump `?v=` on the css/js links in `index.html` (browsers and Pages cache aggressively).
* Blank full-size image but thumbnail fine? The original URL is failing (not LFS, wrong case in name, or LFS quota). Check the
  Network tab status (403 = quota, 404 = wrong path or not an LFS file).
* Grid card says "Couldn't load this thumbnail"? The `thumbs/` file is missing; rerun the build.
* Test any layout without real data: write a small `data.js` with fake entries and local `thumbs/`.

## Dependencies
No build step. Pinned CDN scripts from cdnjs, both optional enhancements: GSAP 3.12.5 (`index.html`) and vanilla-tilt 1.8.1
(loaded by `app.js`, desktop only). Fonts: Google Fonts (Bricolage Grotesque, Manrope, JetBrains Mono) with system fallbacks.
