/* =====================================================================
   app.js — gallery behaviour (no libraries, no build step).

   Input : window.WALLPAPERS from data.js — a list of objects like
             { name, section, video, url, thumb, width, height }

   Sections below:
     1. SETTINGS
     2. SHUFFLE         random order on every page load (and on the Shuffle button)
     3. THUMBNAIL LOADER
     4. CARDS           renderCard() = the HTML of one grid card
     5. FILTER + SCROLL search box, tabs, adding cards while scrolling
     6. LIGHTBOX        the full-size viewer
   ===================================================================== */


/* ---------- 1. SETTINGS ---------- */
const SETTINGS = {
  cardsPerBatch:    96,
  maxParallelLoads: 6,
  retries:          3,
  preloadMargin:    800,
};

const LITE = document.documentElement.classList.contains('lite');   // set by index.html on mobile
if (LITE) Object.assign(SETTINGS, { cardsPerBatch: 48, maxParallelLoads: 4, preloadMargin: 500 });
if (!LITE) {                                                          // card tilt only loads on desktop
  const s = document.createElement('script');
  s.src = 'https://cdnjs.cloudflare.com/ajax/libs/vanilla-tilt/1.8.1/vanilla-tilt.min.js';
  s.async = true;
  document.head.append(s);
}

const $ = (selector) => document.querySelector(selector);

const grid     = $('#grid');
const sentinel = $('#sentinel');
let visible    = [];     // wallpapers matching the current tab + search (in shuffled order)
let shown      = 0;
let activeTab  = 'all';
let searchText = '';


/* ---------- 2. SHUFFLE ----------
   Fisher–Yates: an unbiased shuffle. Runs once at page load, so every
   refresh shows a different order. The Shuffle button runs it again.
   Tabs and search keep the current shuffled order. */
function rand(n) {                     // crypto-grade when available
  if (window.crypto && crypto.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0] % n;
  return Math.floor(Math.random() * n);
}
function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
let pool = shuffle([...(window.WALLPAPERS || [])]);
console.info('[gallery build 11' + (document.documentElement.classList.contains('lite') ? ', lite' : '') + '] shuffled', pool.length, 'items; first:', pool.slice(0, 3).map((w) => w.name));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (!pool.length) $('#empty').textContent = 'Could not load data.js. Rebuild the site and refresh.';

// tab counts + hero intro (GSAP is optional)
for (const k of ['all', 'static', 'live']) {
  const el = document.querySelector('[data-n="' + k + '"]');
  if (el) el.textContent = pool.filter((w) => k === 'all' || w.section === k).length.toLocaleString();
}
const titleEl = $('#title');
if (window.gsap && !calm && titleEl) {
  titleEl.innerHTML = [...titleEl.textContent].map((c) => '<span>' + c + '</span>').join('');
  gsap.from('#title span', { yPercent: 110, rotate: 6, opacity: 0, duration: .9, ease: 'power4.out', stagger: .04 });
  if (!LITE) gsap.from('.topbar', { y: -30, opacity: 0, duration: .8, ease: 'power3.out' });
}


/* ---------- 3. THUMBNAIL LOADER ---------- */
const waiting = [];
let downloading = 0;

const nearScreenWatcher = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      nearScreenWatcher.unobserve(entry.target);
      waiting.push(entry.target);
    }
  }
  startNext();
}, { rootMargin: SETTINGS.preloadMargin + 'px 0px' });

function startNext() {
  while (downloading < SETTINGS.maxParallelLoads && waiting.length) {
    const pic = waiting.shift();
    if (!pic.isConnected) continue;
    const box = pic.getBoundingClientRect();
    if (box.bottom < -1500 || box.top > innerHeight + 1500) {
      nearScreenWatcher.observe(pic);
      continue;
    }
    download(pic);
  }
}

function download(pic) {
  downloading++;
  let attempt = 0;
  const finished = () => { downloading--; startNext(); };

  const tryOnce = () => {
    const probe = new Image();
    probe.decoding = 'async';
    probe.onload = () => {
      pic.style.backgroundImage = 'url("' + probe.src + '")';
      pic.classList.add('loaded');
      pic.parentElement.classList.add('done');
      finished();
    };
    probe.onerror = () => {
      if (++attempt <= SETTINGS.retries) {
        setTimeout(tryOnce, 500 * 2 ** attempt);
      } else {
        pic.parentElement.classList.add('error', 'done');
        finished();
      }
    };
    probe.src = attempt ? pic.dataset.src + '?r=' + attempt : pic.dataset.src;
  };
  tryOnce();
}


/* ---------- 4. CARDS ----------
   Rules to keep things working:
     * the card is a link (<a>) to w.url
     * the thumbnail element has class "pic" and data-src = w.thumb
     * keep data-index on the card -> the lightbox needs it */
function renderCard(w, index) {
  const card = document.createElement('a');
  card.className = 'card';
  card.href = w.url;
  card.title = w.name;
  card.dataset.index = index;
  card.setAttribute('aria-label', w.name);
  const ratio = w.width && w.height ? w.width / w.height : 1.6;   // real image shape
  if (ratio < 0.9) card.classList.add('tall');                      // portrait -> two rows high
  else if (ratio > 2.1) card.classList.add('wide');                 // ultrawide -> two columns wide
  else if (ratio >= 1.2 && w.width >= 1920 && index % 9 === 0) card.classList.add('big');  // feature tile
  card.style.setProperty('--i', index % 12);   // stagger the reveal

  const pic = document.createElement('div');
  pic.className = 'pic';
  pic.dataset.src = w.thumb;
  nearScreenWatcher.observe(pic);
  card.append(pic);

  const caption = document.createElement('span');
  caption.className = 'caption';
  caption.textContent = w.name;
  card.append(caption);

  const tag = document.createElement('span');          // file number, like an evidence index
  tag.className = 'tag';
  tag.textContent = String(index + 1).padStart(3, '0');
  card.append(tag);

  const badges = document.createElement('div');
  badges.className = 'badges';
  const addBadge = (text, cls) => { const b = document.createElement('span'); b.className = 'badge ' + (cls || ''); b.textContent = text; badges.append(b); };
  if (w.width >= 3840) addBadge('4K');
  if (w.video) addBadge('Live', 'live');
  if (badges.childElementCount) card.append(badges);
  return card;
}


/* cursor spotlight + lazy 3D tilt (one delegated listener, no per-card cost until hovered) */
grid.addEventListener('pointermove', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
  card.style.setProperty('--my', (e.clientY - r.top) + 'px');
  if (!card._tilt && window.VanillaTilt && !calm && e.pointerType === 'mouse') {
    VanillaTilt.init(card, { max: 7, speed: 500, scale: 1.03, perspective: 1000 });
    card._tilt = true;
  }
});

/* ---------- 5. FILTER + INFINITE SCROLL ---------- */
function addMoreCards() {
  const end = Math.min(shown + SETTINGS.cardsPerBatch, visible.length);
  const batch = document.createDocumentFragment();
  for (let i = shown; i < end; i++) batch.append(renderCard(visible[i], i));
  grid.append(batch);
  shown = end;
  scrollWatcher.unobserve(sentinel);
  scrollWatcher.observe(sentinel);
}

const scrollWatcher = new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && shown < visible.length) addMoreCards();
}, { rootMargin: '1200px 0px' });
scrollWatcher.observe(sentinel);

function refresh() {
  const query = searchText.trim().toLowerCase();
  visible = pool.filter((w) =>
    (activeTab === 'all' || w.section === activeTab) &&
    (!query || w.name.toLowerCase().includes(query)));

  waiting.length = 0;
  grid.replaceChildren();
  shown = 0;
  const n = visible.length;
  $('#count').textContent = n.toLocaleString() + (n === 1 ? ' wallpaper' : ' wallpapers');
  $('#empty').hidden = n > 0;
  scrollTo({ top: 0, behavior: 'instant' });
  addMoreCards();
}

document.querySelectorAll('.tab').forEach((button) => {
  button.onclick = () => {
    activeTab = button.dataset.tab;
    document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-pressed', b === button));
    refresh();
  };
});

let typingTimer;
$('#search').oninput = (event) => {
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => { searchText = event.target.value; refresh(); }, 200);
};

$('#shuffle').onclick = () => { shuffle(pool); refresh(); };

/* "/" jumps to search, like most gallery sites */
addEventListener('keydown', (event) => {
  if (event.key === '/' && current < 0 && !/input|textarea/i.test(event.target.tagName)) {
    event.preventDefault();
    $('#search').focus();
  }
});

/* back-to-top button */
const toTop = $('#to-top');
const bar = $('#progress');
let scrollQueued = false;
addEventListener('scroll', () => {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    toTop.classList.toggle('show', scrollY > 1200);
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(scrollY / max, 1) : 0) + ')';
  });
}, { passive: true });
toTop.onclick = () => scrollTo({ top: 0, behavior: 'smooth' });


/* ---------- 6. LIGHTBOX ---------- */
const lightbox = $('#lightbox');
const content  = $('#lightbox-content');
let current = -1;                      // index into `visible`; -1 = closed

function openLightbox(index) {
  if (index < 0 || index >= visible.length) return;
  current = index;
  const w = visible[index];

  content.replaceChildren();
  let media;
  if (w.video) {
    media = document.createElement('video');
    media.controls = media.autoplay = media.loop = true;
    media.onloadeddata = () => media.classList.add('ready');
  } else {
    media = document.createElement('img');
    media.alt = w.name;
    media.onload = () => media.classList.add('ready');
  }
  media.src = w.url;                   // always the ORIGINAL file
  media.onerror = () => {              // original unreachable (404, LFS quota...): show the thumbnail instead
    const fallback = document.createElement('img');
    fallback.alt = w.name; fallback.src = w.thumb;
    fallback.onload = () => fallback.classList.add('ready');
    content.replaceChildren(fallback);
    $('#lightbox-caption').textContent = w.name + '  ·  original unavailable';
  };
  content.append(media);

  lightbox.style.setProperty('--lb-bg', 'url("' + w.thumb + '")');   // blurred backdrop

  const size = w.width ? '  ·  ' + w.width + '×' + w.height : '';
  $('#lightbox-caption').textContent = w.name + size + '  ·  ' + (index + 1) + ' of ' + visible.length;
  $('#lightbox-open-link').href = w.url;
  lightbox.classList.add('open');
  if (window.gsap && !calm && !LITE) gsap.fromTo('.lightbox-bar', { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: .5, ease: 'power3.out' });
  document.body.style.overflow = 'hidden';

  const next = visible[index + 1];     // warm the cache for the next image
  if (next && !next.video && !LITE) new Image().src = next.url;
}

function closeLightbox() {
  lightbox.classList.remove('open');
  content.replaceChildren();
  document.body.style.overflow = '';
  current = -1;
}

grid.addEventListener('click', (event) => {
  const card = event.target.closest('.card');
  if (!card) return;
  event.preventDefault();
  openLightbox(+card.dataset.index);
});
$('#lightbox-close').onclick = closeLightbox;
$('#lightbox-prev').onclick  = () => openLightbox(current - 1);
$('#lightbox-next').onclick  = () => openLightbox(current + 1);
lightbox.onclick = (event) => {
  if (event.target === lightbox || event.target === content) closeLightbox();
};

addEventListener('keydown', (event) => {
  if (current < 0) return;
  if (event.key === 'Escape')     closeLightbox();
  if (event.key === 'ArrowLeft')  openLightbox(current - 1);
  if (event.key === 'ArrowRight') openLightbox(current + 1);
});

/* swipe left/right on touch screens */
let touchX = null;
lightbox.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
lightbox.addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  touchX = null;
  if (Math.abs(dx) > 60) openLightbox(current + (dx < 0 ? 1 : -1));
});


/* ---------- CURSOR + MAGNETIC BUTTON (mouse only, optional polish) ---------- */
const cursor = $('#cursor');
if (cursor && matchMedia('(hover: hover) and (pointer: fine)').matches && !calm) {
  document.body.classList.add('has-cursor');
  let cx = innerWidth / 2, cy = innerHeight / 2, tx = cx, ty = cy;
  addEventListener('pointermove', (e) => {
    tx = e.clientX; ty = e.clientY;
    cursor.classList.toggle('big', !!e.target.closest('.card') && current < 0);
  }, { passive: true });
  (function follow() {
    cx += (tx - cx) * .22; cy += (ty - cy) * .22;
    cursor.style.transform = 'translate(' + cx + 'px,' + cy + 'px)';
    requestAnimationFrame(follow);
  })();
}

/* ---------- GRID ROW HEIGHT (so tall/wide/big tiles line up) ---------- */
function setRow() {
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ');
  const colW = parseFloat(cols[0]);
  const ratio = parseFloat(getComputedStyle(grid).getPropertyValue('--row-ratio')) || 1.6;   // from style.css
  if (colW) grid.style.setProperty('--row', (colW / ratio) + 'px');
}
new ResizeObserver(setRow).observe(grid);
setRow();

/* ---------- LIVING BACKDROP: page glows with the colours of the hovered wallpaper ---------- */
const glow = [...document.querySelectorAll('.ambient i')];
let glowIdx = 0, glowCard = null;
grid.addEventListener('pointerover', (e) => {
  if (LITE) return;
  const card = e.target.closest('.card');
  const pic = card && card.querySelector('.pic.loaded');
  if (!pic || card === glowCard) return;
  glowCard = card;
  const next = glow[glowIdx ^ 1];
  next.style.backgroundImage = 'url("' + pic.dataset.src + '")';
  next.classList.add('on');
  glow[glowIdx].classList.remove('on');
  glowIdx ^= 1;
});
grid.addEventListener('mouseleave', () => { glow.forEach((i) => i.classList.remove('on')); glowCard = null; });

/* ---------- START ---------- */
refresh();
