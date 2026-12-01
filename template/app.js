/* =====================================================================
   app.js — gallery behaviour (no libraries, no build step).

   Input : window.WALLPAPERS from data.js — a list of objects like
             { name, section, video, url, thumb, width, height }
           (full description in template/README.md)

   Sections below:
     1. SETTINGS        numbers you can safely tweak
     2. THUMBNAIL LOADER   loads thumbnails a few at a time (so nothing overloads)
     3. CARDS           renderCard() = the HTML of one grid card  <-- edit to change cards
     4. FILTER + SCROLL search box, tabs, adding cards while scrolling
     5. LIGHTBOX        the full-size viewer
   ===================================================================== */


/* ---------- 1. SETTINGS ---------- */
const SETTINGS = {
  cardsPerBatch:    96,   // cards added to the page at a time while scrolling
  maxParallelLoads: 6,    // thumbnails downloading at once (lower = gentler on slow connections)
  retries:          3,    // retry attempts for a thumbnail that fails to load
  preloadMargin:    800,  // px: start loading a thumbnail this far before it scrolls into view
};

const WALLPAPERS = window.WALLPAPERS || [];
const $ = (selector) => document.querySelector(selector);

const grid     = $('#grid');
const sentinel = $('#sentinel');
let visible   = [];      // wallpapers matching the current tab + search
let shown     = 0;       // how many of `visible` are already on the page
let activeTab = 'all';
let searchText = '';


/* ---------- 2. THUMBNAIL LOADER ----------
   Cards are created for many wallpapers, but their thumbnails are only
   downloaded when close to the screen, and never more than
   SETTINGS.maxParallelLoads at once. Failed ones retry with a growing delay. */
const waiting = [];      // thumbnails that are near the screen, queued for download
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
    if (!pic.isConnected) continue;                         // card was removed by a filter
    const box = pic.getBoundingClientRect();
    if (box.bottom < -1500 || box.top > innerHeight + 1500) {
      nearScreenWatcher.observe(pic);                       // scrolled far past: wait until it's near again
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
        setTimeout(tryOnce, 500 * 2 ** attempt);            // wait 1s, 2s, 4s…
      } else {
        pic.parentElement.classList.add('error', 'done');
        finished();
      }
    };
    probe.src = attempt ? pic.dataset.src + '?r=' + attempt : pic.dataset.src;
  };
  tryOnce();
}


/* ---------- 3. CARDS ----------
   renderCard() builds ONE card. Change the markup here to redesign cards.
   Rules to keep things working:
     * the card is a link (<a>) to w.url  -> right-click "Save link as…" gets the original
     * the thumbnail element has class "pic" and data-src = w.thumb  -> the loader fills it in
     * keep data-index on the card -> the lightbox needs it                                   */
function renderCard(w, index) {
  const card = document.createElement('a');
  card.className = 'card';
  card.href = w.url;
  card.title = w.name;
  card.dataset.index = index;
  card.setAttribute('aria-label', w.name);

  const pic = document.createElement('div');
  pic.className = 'pic';
  pic.dataset.src = w.thumb;
  nearScreenWatcher.observe(pic);
  card.append(pic);

  const caption = document.createElement('span');
  caption.className = 'caption';
  caption.textContent = w.name;
  card.append(caption);

  if (w.video) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = 'video';
    card.append(badge);
  }
  return card;
}


/* ---------- 4. FILTER + INFINITE SCROLL ---------- */
function addMoreCards() {
  const end = Math.min(shown + SETTINGS.cardsPerBatch, visible.length);
  const batch = document.createDocumentFragment();
  for (let i = shown; i < end; i++) batch.append(renderCard(visible[i], i));
  grid.append(batch);
  shown = end;
  scrollWatcher.unobserve(sentinel);   // re-check: still near the bottom? then add another batch
  scrollWatcher.observe(sentinel);
}

const scrollWatcher = new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && shown < visible.length) addMoreCards();
}, { rootMargin: '1200px 0px' });
scrollWatcher.observe(sentinel);

function refresh() {
  const query = searchText.trim().toLowerCase();
  visible = WALLPAPERS.filter((w) =>
    (activeTab === 'all' || w.section === activeTab) &&
    (!query || w.name.toLowerCase().includes(query)));

  waiting.length = 0;
  grid.replaceChildren();
  shown = 0;
  $('#count').textContent = visible.length + ' wallpapers';
  scrollTo(0, 0);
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


/* ---------- 5. LIGHTBOX ---------- */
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
  } else {
    media = document.createElement('img');
    media.alt = w.name;
  }
  media.src = w.url;                   // always the ORIGINAL file
  content.append(media);

  const size = w.width ? '  ·  ' + w.width + '×' + w.height : '';
  $('#lightbox-caption').textContent = w.name + size + '  ·  ' + (index + 1) + '/' + visible.length;
  $('#lightbox-open-link').href = w.url;
  lightbox.classList.add('open');
}

function closeLightbox() {
  lightbox.classList.remove('open');
  content.replaceChildren();
  current = -1;
}

grid.addEventListener('click', (event) => {
  const card = event.target.closest('.card');
  if (!card) return;
  event.preventDefault();              // don't navigate; show in the lightbox instead
  openLightbox(+card.dataset.index);
});
$('#lightbox-close').onclick = closeLightbox;
$('#lightbox-prev').onclick  = () => openLightbox(current - 1);
$('#lightbox-next').onclick  = () => openLightbox(current + 1);
lightbox.onclick = (event) => { if (event.target === lightbox || event.target === content) closeLightbox(); };

addEventListener('keydown', (event) => {
  if (current < 0) return;
  if (event.key === 'Escape')     closeLightbox();
  if (event.key === 'ArrowLeft')  openLightbox(current - 1);
  if (event.key === 'ArrowRight') openLightbox(current + 1);
});


/* ---------- START ---------- */
refresh();
