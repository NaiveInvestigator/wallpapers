#!/usr/bin/env python3
"""
Static wallpaper gallery generator.

* Thumbnails (480px WebP) are built into ./site/thumbs, NEVER into the repo
  tree (add `site/` to .gitignore if you run this locally).
* Incremental: every thumbnail is named after the *content hash* of its source
  (for Git LFS files that is the oid in the pointer file, so unchanged images
  are not even downloaded). Existing valid thumbnails are reused; only new or
  changed images are processed.
* Strict: every thumbnail is written atomically, re-opened and decoded to
  verify it, failed ones are retried, and the script exits non-zero if any
  image still has no valid thumbnail (so CI never deploys a broken gallery).
* The page itself lives in ./template (index.html, style.css, app.js): edit it freely, no Python
  needed. This script copies it to ./site and writes data.js (the wallpaper list) beside it.
* The page lazy-loads thumbnails through a throttled queue. The thumbnail is
  drawn as a CSS background of a link to the real image, so right click ->
  "Save link as" downloads the original from media.githubusercontent.com, and
  the lightbox shows the original too.

Storage backends for thumbnails:
  * local (default): ./site/thumbs, shipped inside the Pages artifact.
  * Cloudflare R2 (or any S3-compatible bucket): set R2_BUCKET and friends
    (see below). The bucket is the persistent cache: only thumbnails missing
    from it are built and uploaded, every upload is size-checked, and the
    Pages site shrinks to a single index.html.

    R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET,
    R2_PUBLIC_URL  (e.g. https://pub-xxxx.r2.dev or https://thumbs.example.com)
    R2_ENDPOINT    (optional override, for other S3-compatible services)

ffmpeg (only for .mp4 preview frames) is detected automatically and installed if missing
(bundled build via pip, else the system package manager when no password is needed).

Usage:
    pip install pillow boto3      # boto3 only for R2; ffmpeg only for the .mp4 frame
    python generate_gallery.py    # -> ./site
    python generate_gallery.py --prune   # R2: also delete thumbnails no longer used
"""
import argparse
import hashlib
import importlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent
SECTIONS = [("static", "static_wallpapers"), ("live", "live_wallpapers")]
IMG_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"}
VID_EXT = {".mp4", ".webm", ".mov"}
THUMB_W = 480
THUMB_Q = 78
REPO = "NaiveInvestigator/wallpapers"
LFS_MAGIC = b"version https://git-lfs.github.com/spec/v1"


def media_url(rel: str, branch: str) -> str:
    return f"https://media.githubusercontent.com/media/{REPO}/refs/heads/{quote(branch)}/{quote(rel)}"


def content_id(path: Path):
    """(id, is_lfs_pointer). LFS pointer -> oid from the pointer; else sha256 of the file."""
    with open(path, "rb") as f:
        head = f.read(512)
        if head.startswith(LFS_MAGIC):
            m = re.search(rb"oid sha256:([0-9a-f]{64})", head)
            if m:
                return m.group(1).decode()[:20], True
        h = hashlib.sha256(head)
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:20], False


def download(url: str, dest: Path, tries: int = 4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "wallpaper-gallery"})
            with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
                shutil.copyfileobj(r, f)
            if dest.stat().st_size == 0:
                raise IOError("empty download")
            return
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(2 ** i)


_s3 = None


def r2_client():
    global _s3
    if _s3 is None:
        import boto3
        from botocore.config import Config
        endpoint = os.environ.get("R2_ENDPOINT") or f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com"
        _s3 = boto3.client(
            "s3", endpoint_url=endpoint, region_name="auto",
            aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
            aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
            config=Config(retries={"max_attempts": 6, "mode": "standard"}),
        )
    return _s3


def r2_list() -> dict:
    """{thumbnail_filename: size} for everything under thumbs/ in the bucket."""
    found = {}
    pages = r2_client().get_paginator("list_objects_v2").paginate(Bucket=os.environ["R2_BUCKET"], Prefix="thumbs/")
    for page in pages:
        for o in page.get("Contents", []):
            found[o["Key"][len("thumbs/"):]] = o["Size"]
    return found


def r2_put(name: str, path: Path):
    bucket, key = os.environ["R2_BUCKET"], f"thumbs/{name}"
    r2_client().upload_file(str(path), bucket, key, ExtraArgs={
        "ContentType": "image/webp",
        "CacheControl": "public, max-age=31536000, immutable"})
    head = r2_client().head_object(Bucket=bucket, Key=key)  # confirm it really landed
    if head["ContentLength"] != path.stat().st_size:
        raise IOError(f"upload size mismatch for {name}")


def thumb_url(name: str, use_r2: bool) -> str:
    if use_r2:
        return os.environ["R2_PUBLIC_URL"].rstrip("/") + "/thumbs/" + name
    return "thumbs/" + name


def find_ffmpeg():
    """Return a usable ffmpeg path, installing one if needed:
    1) ffmpeg on PATH  2) bundled static build via pip (imageio-ffmpeg, no sudo, installed into
    ~/.cache/wallpaper-gallery)  3) the system package manager (only if it needs no password)."""
    found = shutil.which("ffmpeg")
    if found:
        return found
    libdir = Path.home() / ".cache" / "wallpaper-gallery" / "pylib"

    def from_pkg():
        if str(libdir) not in sys.path:
            sys.path.insert(0, str(libdir))
        try:
            importlib.invalidate_caches()
            import imageio_ffmpeg
            exe = imageio_ffmpeg.get_ffmpeg_exe()
            return exe if exe and Path(exe).exists() else None
        except Exception:  # noqa: BLE001
            return None

    exe = from_pkg()
    if exe:
        return exe

    print("ffmpeg not found -> installing a bundled copy (pip: imageio-ffmpeg) ...")
    try:
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--target", str(libdir),
                        "imageio-ffmpeg"], check=True, timeout=600)
        exe = from_pkg()
        if exe:
            print(f"  installed: {exe}")
            return exe
    except Exception as e:  # noqa: BLE001
        print(f"  pip install failed: {e}")

    cmds = [("apt-get", ["apt-get", "install", "-y", "-qq", "ffmpeg"]),
            ("dnf", ["dnf", "install", "-y", "ffmpeg"]),
            ("pacman", ["pacman", "-S", "--noconfirm", "ffmpeg"]),
            ("brew", ["brew", "install", "ffmpeg"])]
    for tool, cmd in cmds:
        if not shutil.which(tool):
            continue
        if tool != "brew" and hasattr(os, "geteuid") and os.geteuid() != 0:
            cmd = ["sudo", "-n"] + cmd  # -n: never prompt; just fail if a password is needed
        print(f"  trying: {' '.join(cmd)}")
        try:
            subprocess.run(cmd, check=True, timeout=900)
        except Exception as e:  # noqa: BLE001
            print(f"  failed: {e}")
        found = shutil.which("ffmpeg")
        if found:
            return found
        break
    return None


PLACEHOLDER = "videoplaceholder-480x270.webp"


def video_placeholder(prefix, tdir, use_r2):
    """Dark tile with a play icon, used for videos when ffmpeg isn't installed.
    Not cached under the video's own hash, so a later run with ffmpeg builds the real frame."""
    from PIL import Image, ImageDraw
    work = Path(tempfile.mkdtemp())
    try:
        im = Image.new("RGB", (480, 270), (28, 28, 36))
        ImageDraw.Draw(im).polygon([(210, 95), (210, 175), (280, 135)], fill=(230, 230, 235))
        part = work / PLACEHOLDER
        im.save(part, "WEBP", quality=THUMB_Q)
        if use_r2:
            r2_put(PLACEHOLDER, part)
        else:
            tmp = Path(tdir) / (PLACEHOLDER + ".part")
            shutil.copyfile(part, tmp)
            os.replace(tmp, Path(tdir) / PLACEHOLDER)
        return prefix, PLACEHOLDER, "placeholder"
    finally:
        shutil.rmtree(work, ignore_errors=True)


def make_thumb(job):
    """Returns (prefix, thumb_filename | None, status)."""
    from PIL import Image, ImageFile, ImageOps
    Image.MAX_IMAGE_PIXELS = None
    ImageFile.LOAD_TRUNCATED_IMAGES = True  # e.g. a JPEG missing its last byte still renders fine
    prefix, src, url, is_pointer, is_video, tdir, existing, use_r2 = job
    tdir = Path(tdir)

    if existing and use_r2:  # already in the bucket (uploads are size-verified)
        return prefix, existing, "cached"
    if existing:  # local: reuse only if it really decodes
        try:
            with Image.open(tdir / existing) as t:
                t.load()
            return prefix, existing, "cached"
        except Exception:  # noqa: BLE001
            (tdir / existing).unlink(missing_ok=True)

    ffbin = os.environ.get("FFMPEG_BIN") or shutil.which("ffmpeg")
    if is_video and not ffbin:
        try:
            return video_placeholder(prefix, tdir, use_r2)
        except Exception as e:  # noqa: BLE001
            return prefix, None, f"failed: {e}"

    work = Path(tempfile.mkdtemp())
    try:
        local = Path(src)
        if is_pointer:  # LFS pointer in checkout -> fetch just this one original
            local = work / ("src" + local.suffix)
            download(url, local)
        open_path = local
        if is_video:
            open_path = work / "frame.png"
            for seek in ("1", "0"):  # 1s in; fall back to the first frame for very short clips
                subprocess.run([ffbin, "-y", "-loglevel", "error", "-ss", seek, "-i", str(local),
                                "-frames:v", "1", str(open_path)], check=True, timeout=180)
                if open_path.exists() and open_path.stat().st_size > 0:
                    break
        with Image.open(open_path) as im:
            ow, oh = im.size
            name = f"{prefix}-{ow}x{oh}.webp"
            im.draft("RGB", (THUMB_W * 2, THUMB_W * 2))
            im = ImageOps.exif_transpose(im)
            im = im.convert("RGBA" if im.mode in ("P", "LA", "PA", "RGBA") else "RGB")
            im.thumbnail((THUMB_W, THUMB_W * 4), Image.LANCZOS)
            part = (work if use_r2 else tdir) / (name + ".part")
            im.save(part, "WEBP", quality=THUMB_Q, method=4)
        with Image.open(part) as chk:  # verify what we wrote
            chk.load()
        if use_r2:
            r2_put(name, part)
        else:
            os.replace(part, tdir / name)  # atomic: no half-written files in the cache
        return prefix, name, "new"
    except Exception as e:  # noqa: BLE001
        return prefix, None, f"failed: {e}"
    finally:
        shutil.rmtree(work, ignore_errors=True)


def collect(branch: str):
    entries = []
    for section, folder in SECTIONS:
        d = ROOT / folder
        if not d.is_dir():
            continue
        for p in sorted(d.iterdir(), key=lambda x: x.name.lower()):
            ext = p.suffix.lower()
            if not p.is_file() or (ext not in IMG_EXT and ext not in VID_EXT):
                continue
            rel = f"{folder}/{p.name}"
            cid, is_ptr = content_id(p)
            entries.append({"rel": rel, "path": p, "s": section, "v": ext in VID_EXT,
                            "u": media_url(rel, branch), "ptr": is_ptr,
                            "prefix": f"{cid}w{THUMB_W}"})
    return entries


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="site")
    ap.add_argument("--branch", default=os.environ.get("GITHUB_REF_NAME", "main"))
    ap.add_argument("--template", default="template",
                    help="folder with index.html, style.css, app.js (default: ./template)")
    ap.add_argument("--prune", action="store_true", help="R2: delete thumbnails no longer referenced")
    ap.add_argument("--no-install-ffmpeg", dest="install_ffmpeg", action="store_false",
                    help="don't try to install ffmpeg if it is missing")
    ap.add_argument("--workers", type=int, default=min(8, (os.cpu_count() or 2) * 2))
    args = ap.parse_args()

    out = ROOT / args.out
    template = ROOT / args.template
    if not (template / "index.html").is_file():
        sys.exit(f"Template folder not found or missing index.html: {template}")
    tdir = out / "thumbs"
    out.mkdir(parents=True, exist_ok=True)
    use_r2 = bool(os.environ.get("R2_BUCKET"))
    if use_r2:
        missing = [k for k in ("R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_PUBLIC_URL") if not os.environ.get(k)]
        if missing or not (os.environ.get("R2_ACCOUNT_ID") or os.environ.get("R2_ENDPOINT")):
            sys.exit(f"R2_BUCKET is set but missing env: {missing or ['R2_ACCOUNT_ID']}")
        print(f"Thumbnail storage: R2 bucket '{os.environ['R2_BUCKET']}'")
    else:
        tdir.mkdir(parents=True, exist_ok=True)
        print("Thumbnail storage: local ./site/thumbs")

    entries = collect(args.branch)
    print(f"Found {len(entries)} files")

    if use_r2:
        cached = {n.split("-")[0]: n for n, size in r2_list().items() if size > 0}
    else:
        for f in tdir.glob("*.part"):  # leftovers from an interrupted run
            f.unlink()
        cached = {f.name.split("-")[0]: f.name for f in tdir.glob("*.webp")}

    uniq = {}  # identical content -> one thumbnail (also avoids write races)
    for e in entries:
        uniq.setdefault(e["prefix"], e)
    jobs = [(pfx, str(e["path"]), e["u"], e["ptr"], e["v"], str(tdir), cached.get(pfx), use_r2)
            for pfx, e in uniq.items()]
    print(f"{sum(1 for j in jobs if j[6])} cached candidates, {sum(1 for j in jobs if not j[6])} to build")

    todo_vid = [e for pfx, e in uniq.items() if e["v"] and pfx not in cached]
    if todo_vid:  # only look for / install ffmpeg when a video thumbnail actually has to be built
        ff = find_ffmpeg() if args.install_ffmpeg else shutil.which("ffmpeg")
        if ff:
            os.environ["FFMPEG_BIN"] = ff  # inherited by the worker processes
        else:
            print(f"WARNING: ffmpeg unavailable -> using a placeholder tile for {len(todo_vid)} video(s). "
                  "Install ffmpeg for real preview frames.")

    results = {}
    with ProcessPoolExecutor(max_workers=args.workers) as ex:
        for i, r in enumerate(ex.map(make_thumb, jobs, chunksize=4), 1):
            results[r[0]] = r
            if i % 100 == 0 or i == len(jobs):
                print(f"  processed {i}/{len(jobs)}")

    # retry failures once, serially
    failed = [j for j in jobs if results[j[0]][1] is None]
    for j in failed:
        print(f"  retrying {Path(j[1]).name}: {results[j[0]][2]}")
        results[j[0]] = make_thumb(j)

    still = [(e["rel"], results[e["prefix"]][2]) for e in entries if results[e["prefix"]][1] is None]
    # final verification: every referenced thumbnail exists and is non-empty
    remote = r2_list() if use_r2 else None
    for e in entries:
        name = results[e["prefix"]][1]
        if not name:
            continue
        if use_r2:
            ok = remote.get(name, 0) > 0
        else:
            ok = (tdir / name).is_file() and (tdir / name).stat().st_size > 0
        if not ok:
            still.append((e["rel"], "thumbnail missing/empty in storage"))
    if still:
        print("\nTHUMBNAIL FAILURES:", file=sys.stderr)
        for rel, why in still:
            print(f"  - {rel}: {why}", file=sys.stderr)
        sys.exit(1)

    stats = {}
    for r in results.values():
        stats[r[2]] = stats.get(r[2], 0) + 1
    extra = f", {stats['placeholder']} placeholder" if stats.get("placeholder") else ""
    print(f"Thumbnails OK: {stats.get('new', 0)} new, {stats.get('cached', 0)} reused{extra}")

    keep = {r[1] for r in results.values()}
    if use_r2:
        stale = [n for n in remote if n not in keep]
        if args.prune and stale:
            for i in range(0, len(stale), 1000):
                r2_client().delete_objects(Bucket=os.environ["R2_BUCKET"], Delete={
                    "Objects": [{"Key": f"thumbs/{n}"} for n in stale[i:i + 1000]]})
            print(f"Pruned {len(stale)} unused thumbnails from the bucket")
        elif stale:
            print(f"{len(stale)} unused thumbnails left in bucket (use --prune to delete)")
    else:
        for f in tdir.iterdir():  # prune thumbnails of deleted/changed images
            if f.name not in keep:
                f.unlink()

    data = []
    for e in entries:
        name = results[e["prefix"]][1]
        w, h = map(int, name[:-5].split("-")[1].split("x"))
        data.append({"name": e["path"].name, "section": e["s"], "video": e["v"],
                     "url": e["u"], "thumb": thumb_url(name, use_r2), "width": w, "height": h})

    # The website = the template folder (copied as-is) + data.js (generated list of wallpapers).
    shutil.copytree(template, out, dirs_exist_ok=True, ignore=shutil.ignore_patterns("README*", ".*"))
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (out / "data.js").write_text(f"window.WALLPAPERS = {payload};\n", encoding="utf-8")
    (out / ".nojekyll").write_text("")
    print(f"Done -> {out / 'index.html'}  ({len(data)} items, template: {template.name}/)")


if __name__ == "__main__":
    main()
