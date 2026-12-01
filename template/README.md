# Gallery template

This folder is the **look and behaviour of the website**. `generate_gallery.py` copies it into
`site/` and adds two generated things next to it: `data.js` (the wallpaper list) and `thumbs/`
(thumbnails). Nothing here needs Python knowledge.

| File         | What to edit it for                                              |
|--------------|------------------------------------------------------------------|
| `style.css`  | Colours, card size/shape, fonts, spacing (start at the top `:root` block) |
| `index.html` | Page title, heading, which tabs exist, general layout            |
| `app.js`     | Behaviour; `renderCard()` is the HTML of one card                |

## Try your changes

```bash
python generate_gallery.py              # builds ./site (uses this folder)
python -m http.server -d site 8000      # then open http://localhost:8000
```

Edit, rebuild, refresh. To keep several designs, copy this folder (e.g. `template-dark/`)
and build with `python generate_gallery.py --template template-dark`.

## The data you get (`window.WALLPAPERS`)

An array with one object per wallpaper:

| Field     | Example                                   | Meaning                                        |
|-----------|-------------------------------------------|------------------------------------------------|
| `name`    | `"anime-girl-1.jpg"`                      | File name                                      |
| `section` | `"static"` or `"live"`                    | Which folder it came from (used by the tabs)   |
| `video`   | `false`                                   | `true` for video files                         |
| `url`     | `"https://media.githubusercontent.com/…"` | The full-size original — use for links/downloads |
| `thumb`   | `"thumbs/3f9a…w480-1920x1080.webp"`       | Small preview — use for grid images            |
| `width`, `height` | `1920`, `1080`                    | Original dimensions                            |

## Rules app.js relies on (keep these when restyling)

* Element ids in `index.html`: `grid`, `sentinel`, `search`, `count`, `lightbox`,
  `lightbox-content`, `lightbox-caption`, `lightbox-open-link`, `lightbox-prev`,
  `lightbox-next`, `lightbox-close`.
* Tab buttons have class `tab` and a `data-tab` of `all`, `static` or `live`.
* Cards are links to `url`; the thumbnail is a `div.pic` (a CSS background, so right-click →
  "Save link as…" saves the original, not the thumbnail).
* CSS classes toggled by the script: `.pic.loaded`, `.card.done`, `.card.error`,
  `#lightbox.open`.
