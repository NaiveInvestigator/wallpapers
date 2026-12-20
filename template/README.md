# Gallery template

This folder is the **look and behaviour of the website**. `generate_gallery.py` copies it into
`site/` and adds `data.js` (the wallpaper list) and `thumbs/` (thumbnails). No Python knowledge needed.

| File         | What to edit it for                                                         |
|--------------|-----------------------------------------------------------------------------|
| `style.css`  | Colours, tile size/shape, fonts, spacing: **only the single `:root` block at the top** |
| `index.html` | Title, heading, which tabs exist, layout                                    |
| `app.js`     | Behaviour (shuffle, tile shapes, lightbox); `renderCard()` is one card      |

## Try your changes

```bash
python generate_gallery.py              # builds ./site (uses this folder)
python -m http.server -d site 8000      # then open http://localhost:8000
```

Browsers cache css/js: after editing them, bump the `?v=` number on their links in `index.html`.

## Behaviour

* The list is **shuffled on every page load** (and by the Shuffle button). Tabs and search keep that order.
* Tile shapes follow each image's real size: portrait → `.tall` (2 rows), ultrawide → `.wide` (2 columns),
  every 9th large landscape → `.big` (2×2). Change the rules in `renderCard()`; the standard tile shape is
  `--row-ratio` in `style.css`.
* Palette: slate-blue page, amber accent (`--accent`). Hovering a card shows corner brackets, its file number (`.tag`) and a lens cursor.
* Hovering a card makes the page backdrop glow with that wallpaper's colours (`.ambient`).

## The data (`window.WALLPAPERS`)

| Field | Example | Meaning |
|-------|---------|---------|
| `name` | `"anime-girl-1.jpg"` | File name |
| `section` | `"static"` or `"live"` | Folder it came from (used by the tabs) |
| `video` | `false` | `true` for video files |
| `url` | `"https://media.githubusercontent.com/…"` | Full-size original (links, lightbox, downloads) |
| `thumb` | `"thumbs/3f9a…w480-1920x1080.webp"` | Small preview for the grid |
| `width`, `height` | `1920`, `1080` | Original size; drives tile shapes |

## Rules app.js relies on (keep these when restyling)

* **Element ids** in `index.html`: `grid`, `sentinel`, `search`, `count`, `empty`, `title`, `shuffle`, `to-top`,
  `progress`, `cursor`, `lightbox`, `lightbox-content`, `lightbox-caption`, `lightbox-open-link`,
  `lightbox-prev`, `lightbox-next`, `lightbox-close`. Also a `.ambient` element containing two `<i>`.
* **Tabs:** buttons with class `tab` and `data-tab` of `all`, `static` or `live`; an optional `<b data-n="all|static|live">`
  inside shows the count.
* **Cards** are links to `url`; the thumbnail is a `div.pic` (a CSS background, so "Save link as…" saves the original).
* **Classes the script toggles:** `.pic.loaded`, `.card.done`, `.card.error`, `.card.tall/.wide/.big`,
  `#lightbox.open`, `#lightbox .ready`, `.to-top.show`, `.ambient i.on`, `#cursor.big`, `body.has-cursor`.
* **Optional CDN scripts** (GSAP 3.12.5, vanilla-tilt 1.8.1 from cdnjs) only add animation and card tilt. The page
  works without them; remove the two `<script>` tags to go fully self-contained.
