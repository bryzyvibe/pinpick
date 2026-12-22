// Pinpick content script: iPhone-Photos-style select mode for Pinterest, with a pick tray
// that survives navigation, reloads and tabs.
(() => {
  'use strict';
  const VERSION = (() => {
    try {
      return chrome.runtime.getManifest().version;
    } catch (_) {
      return '0';
    }
  })();
  if (window.__pinpickLoaded === VERSION && document.getElementById('pinpick-root')) return;
  window.__pinpickLoaded = VERSION;

  // An update reloads the extension: retire the older copy still running in this tab.
  document.dispatchEvent(new CustomEvent('pinpick:shutdown'));
  document.getElementById('pinpick-root')?.remove();
  document.getElementById('pinpick-style')?.remove();
  document.documentElement.classList.remove('pinpick-on');
  document.querySelectorAll('.pinpick-veil, .pinpick-mark, .pinpick-open, .pinpick-preview').forEach((el) => el.remove());

  const ID_ATTR = 'data-pinpick-id';
  const SEL_ATTR = 'data-pinpick-sel';
  const TILE_SELECTOR = '[data-grid-item="true"], [data-test-id="pin"]';
  const VIDEO_SELECTOR = 'video:not(.pinpick-preview)';
  const MEDIA_SELECTOR = `img[src*="pinimg.com"], ${VIDEO_SELECTOR}`;
  const STORE_KEY = 'pinpickTray';
  const TOPIC_KEY = 'pinpick:topic';

  const state = {
    active: false,
    busy: false,
    tray: new Map(), // id -> item, in pick order. Persisted to chrome.storage.local.
  };
  let drag = null; // { value, last }
  let lastPointer = null;
  let flashTimer = null;
  let passThrough = false; // lets our own programmatic "open pin" clicks reach Pinterest

  // ---------------------------------------------------------------------------
  // Styles that live in the page (check marks and the open button on tiles)
  // ---------------------------------------------------------------------------
  const pageStyle = document.createElement('style');
  pageStyle.id = 'pinpick-style';
  pageStyle.textContent = `
    .pinpick-veil, .pinpick-mark, .pinpick-open { position: absolute !important; z-index: 40 !important; }
    .pinpick-veil, .pinpick-mark { pointer-events: none !important; }
    .pinpick-veil { inset: 0; border-radius: inherit; opacity: 0;
      transition: opacity .18s ease; background: rgba(0,0,0,.16); box-shadow: inset 0 0 0 3px #0A84FF; }
    .pinpick-mark { top: 10px; right: 10px; width: 26px; height: 26px; border-radius: 50%;
      box-sizing: border-box; border: 2px solid rgba(255,255,255,.96); background: rgba(0,0,0,.28);
      box-shadow: 0 1px 6px rgba(0,0,0,.4); display: flex; align-items: center; justify-content: center;
      opacity: 0; transform: scale(.5);
      transition: opacity .18s ease, transform .24s cubic-bezier(.2,.9,.3,1.35), background-color .15s ease; }
    .pinpick-mark svg { width: 14px; height: 14px; opacity: 0; transform: scale(.4);
      transition: opacity .14s ease, transform .22s cubic-bezier(.2,.9,.3,1.5); }
    .pinpick-open { right: 8px; bottom: 8px; height: 26px; padding: 0 10px 0 8px; border-radius: 999px;
      display: none; align-items: center; gap: 4px; border: 1px solid rgba(255,255,255,.14);
      background: rgba(22,22,24,.72); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
      color: #fff; font: 600 11.5px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
      cursor: pointer; opacity: 0; transition: opacity .15s ease, background-color .15s ease; }
    .pinpick-open svg { width: 13px; height: 13px; }
    .pinpick-open:hover { background: rgba(10,132,255,.92); }
    html.pinpick-on .pinpick-mark { opacity: 1; transform: scale(1); }
    html.pinpick-on .pinpick-open { display: inline-flex; }
    html.pinpick-on [${ID_ATTR}]:hover .pinpick-open { opacity: 1; }
    html.pinpick-on [${ID_ATTR}] { cursor: pointer !important; -webkit-user-select: none !important; user-select: none !important; }
    html.pinpick-on [${ID_ATTR}] * { pointer-events: none !important; }
    html.pinpick-on [${ID_ATTR}] .pinpick-open { pointer-events: auto !important; }
    html.pinpick-on [${SEL_ATTR}] .pinpick-mark { background: #0A84FF; }
    html.pinpick-on [${SEL_ATTR}] .pinpick-mark svg { opacity: 1; transform: scale(1); }
    html.pinpick-on [${SEL_ATTR}] .pinpick-veil { opacity: 1; }
    .pinpick-preview { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important;
      object-fit: cover; z-index: 39 !important; pointer-events: none !important; border-radius: inherit;
      opacity: 0; transition: opacity .2s ease; background: transparent; }
    .pinpick-preview.pinpick-playing { opacity: 1; }
  `;
  document.documentElement.appendChild(pageStyle);

  const CHECK_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const OPEN_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M9 7h8v8"/></svg>';

  // ---------------------------------------------------------------------------
  // Where picks get filed: the search / board you came from. Pin pages inherit it,
  // so going deeper from "ui animation" still files under "ui animation".
  // ---------------------------------------------------------------------------
  function topicFromUrl(href) {
    const url = new URL(href);
    const q = url.searchParams.get('q');
    if (q && q.trim()) return q.trim();
    const parts = url.pathname.split('/').filter(Boolean).map((p) => {
      try {
        return decodeURIComponent(p);
      } catch (_) {
        return p;
      }
    });
    if (!parts.length) return 'Home feed';
    if (parts[0] === 'pin') return null; // inherit
    if (parts[0] === 'ideas') return parts[1] ? parts[1].replace(/-/g, ' ') : 'Ideas';
    if (['search', 'today', 'settings', 'business', 'notifications', 'messages'].includes(parts[0])) return null;
    if (parts.length === 1) return parts[0];
    if (parts[1].startsWith('_')) return parts[0];
    return parts.slice(1).map((p) => p.replace(/-/g, ' ')).join(' - ');
  }

  function currentTopic() {
    const t = topicFromUrl(location.href);
    try {
      if (t) sessionStorage.setItem(TOPIC_KEY, t);
      return t || sessionStorage.getItem(TOPIC_KEY) || 'Pins';
    } catch (_) {
      return t || 'Pins';
    }
  }

  function today() {
    const d = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // ---------------------------------------------------------------------------
  // Finding pins and their media
  // ---------------------------------------------------------------------------
  function pinIdFromHref(href) {
    const m = href && href.match(/\/pin\/([^/?#]+)/);
    return m ? m[1] : null;
  }

  function bestSrc(img) {
    const set = img.getAttribute('srcset');
    if (set) {
      const urls = set.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
      if (urls.length) return urls[urls.length - 1];
    }
    return img.currentSrc || img.src;
  }

  // Largest picture or video in an element. Video pins often have no <img> at all — only a <video>.
  function mainMedia(scope, { skipGrid = false } = {}) {
    let best = null;
    let bestArea = 0;
    scope.querySelectorAll(MEDIA_SELECTOR).forEach((el) => {
      if (skipGrid && el.closest('[data-grid-item]')) return;
      if (host.contains(el)) return;
      if (el.tagName === 'VIDEO' && !/pinimg\.com/.test(el.getAttribute('poster') || '') && !/pinimg\.com/.test(el.currentSrc || '')) return;
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    });
    return bestArea >= 50 * 50 ? best : null;
  }

  function mediaSrc(el) {
    if (!el) return null;
    if (el.tagName === 'VIDEO') return el.getAttribute('poster') || null;
    return bestSrc(el);
  }

  function hashOf(url) {
    const m = url && url.match(/\/([0-9a-f]{16,})(?:\.\d+)?\.[a-z0-9]+(?:$|\?)/i);
    return m ? m[1] : null;
  }

  // The element that exactly wraps the picture, so the check mark sits on the image, not the caption.
  function mediaBox(media, tile) {
    const ih = media.getBoundingClientRect().height;
    let box = media.parentElement;
    let el = box;
    while (el && el !== tile) {
      if (el.getBoundingClientRect().height > ih + 6) break;
      box = el;
      el = el.parentElement;
    }
    return box || tile;
  }

  function pinIdOf(tile) {
    const a = tile.matches('a[href*="/pin/"]') ? tile : tile.querySelector('a[href*="/pin/"]');
    return a ? pinIdFromHref(a.getAttribute('href')) : null;
  }

  // Stable key: pin id when there's a link, otherwise the media file hash
  // (logged-out "gated" tiles have no /pin/ link).
  function tileIdentity(tile) {
    const pinId = pinIdOf(tile);
    if (pinId) return pinId;
    for (const el of tile.querySelectorAll(MEDIA_SELECTOR)) {
      const h = hashOf(mediaSrc(el));
      if (h) return `h-${h}`;
    }
    return null;
  }

  // The tile's video address, read from Pinterest's own page data by page-probe.js (instant, no network).
  function videoUrlOf(tile) {
    if (!tile || !tile.matches || !tile.matches(TILE_SELECTOR)) return '';
    tile.setAttribute('data-pinpick-ask', '');
    document.dispatchEvent(new CustomEvent('pinpick:annotate'));
    tile.removeAttribute('data-pinpick-ask');
    return tile.getAttribute('data-pinpick-v') || '';
  }

  // The pin's title, read from Pinterest's own page data by page-probe.js.
  function titleOf(tile) {
    if (!tile || !tile.matches || !tile.matches(TILE_SELECTOR)) return '';
    tile.setAttribute('data-pinpick-ask-t', '');
    document.dispatchEvent(new CustomEvent('pinpick:title'));
    tile.removeAttribute('data-pinpick-ask-t');
    return tile.getAttribute('data-pinpick-t') || '';
  }
  // Picture descriptions Pinterest writes are fine names too; "Pin" alone isn't.
  function usefulAlt(alt) {
    const a = String(alt || '').replace(/\s+/g, ' ').trim();
    return a.length > 3 && !/^(pin|image|photo|video)( page)?$/i.test(a) ? a.slice(0, 100) : '';
  }

  function isVideoTile(scope) {
    if (scope.querySelector(VIDEO_SELECTOR)) return true;
    if (videoUrlOf(scope)) return true;
    if (scope.querySelector('[data-test-id*="video" i], [data-test-id*="duration" i]')) return true;
    const ident = scope.querySelector('[data-test-id="PinTypeIdentifier"]');
    if (ident && /\d:\d{2}/.test(ident.textContent)) return true;
    return [...scope.querySelectorAll('span, div')].some(
      (el) => el.childElementCount === 0 && /^\d{1,2}:\d{2}$/.test(el.textContent.trim())
    );
  }

  function buildItem(id, pinId, scope, media) {
    const video = scope.querySelector(VIDEO_SELECTOR);
    const poster = video && /pinimg\.com/.test(video.getAttribute('poster') || '') ? video.getAttribute('poster') : null;
    // Prefer a real still (img) for the picture; fall back to the video poster.
    const img = media && media.tagName === 'IMG' ? media : scope.querySelector('img[src*="i.pinimg.com"]');
    return {
      id,
      pinId,
      src: (img && bestSrc(img)) || poster || mediaSrc(media),
      poster,
      videoUrl: videoUrlOf(scope) || null,
      isVideo: isVideoTile(scope),
      alt: (img && img.alt) || '',
      title: titleOf(scope) || usefulAlt(img && img.alt),
      topic: currentTopic(),
      day: today(),
      folder: `${currentTopic()} ${today()}`, // kept for picks saved by older versions
    };
  }

  function decorate(tile) {
    const id = tileIdentity(tile);
    if (!id) return;
    if (tile.getAttribute(ID_ATTR) !== id) tile.setAttribute(ID_ATTR, id);

    if (!tile.querySelector('.pinpick-mark')) {
      const media = mainMedia(tile);
      if (media) {
        const box = mediaBox(media, tile);
        if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
        const veil = document.createElement('div');
        veil.className = 'pinpick-veil';
        const mark = document.createElement('div');
        mark.className = 'pinpick-mark';
        mark.innerHTML = CHECK_SVG;
        const open = document.createElement('div');
        open.className = 'pinpick-open';
        open.title = 'Open this pin (picks are kept)';
        open.innerHTML = `${OPEN_SVG}<span>Open</span>`;
        box.append(veil, mark, open);
      }
    }

    if (state.tray.has(id)) tile.setAttribute(SEL_ATTR, '');
    else tile.removeAttribute(SEL_ATTR);
  }

  function findTiles() {
    const tiles = new Set();
    document.querySelectorAll(MEDIA_SELECTOR).forEach((el) => {
      if (host.contains(el)) return;
      const tile = el.closest(TILE_SELECTOR) || el.closest('a[href*="/pin/"]');
      if (tile) tiles.add(tile);
    });
    return tiles;
  }

  function scan() {
    findTiles().forEach(decorate);
  }

  let scanTimer = null;
  function scheduleScan() {
    if (!state.active || scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      if (state.active) scan();
    }, 120);
  }

  // Pinterest keeps adding, recycling and swapping media (image -> video) as you scroll.
  new MutationObserver(scheduleScan).observe(document.documentElement, { childList: true, subtree: true });

  // ---------------------------------------------------------------------------
  // The tray (persisted, shared by all Pinterest tabs)
  // ---------------------------------------------------------------------------
  let saveTimer = null;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        chrome.storage.local.set({ [STORE_KEY]: [...state.tray.values()] });
      } catch (_) {
        /* extension reloaded; page needs a refresh */
      }
    }, 120);
  }

  function loadTray(list) {
    state.tray = new Map((Array.isArray(list) ? list : []).map((it) => [it.id, it]));
    document.querySelectorAll(`[${ID_ATTR}]`).forEach((t) => {
      if (state.tray.has(t.getAttribute(ID_ATTR))) t.setAttribute(SEL_ATTR, '');
      else t.removeAttribute(SEL_ATTR);
    });
    render();
  }

  try {
    chrome.storage.local.get(STORE_KEY).then((res) => loadTray(res[STORE_KEY]));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[STORE_KEY]) return;
      const next = changes[STORE_KEY].newValue || [];
      const same =
        next.length === state.tray.size && next.every((it) => state.tray.has(it.id));
      if (!same) loadTray(next);
    });
  } catch (_) {}

  // ---------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------
  function tileFrom(node) {
    if (!node || !node.closest) return null;
    return node.closest(`[${ID_ATTR}]`);
  }

  // Find a tile under a point even if something (a hover overlay, our toolbar) sits on top.
  function tileAt(x, y) {
    return tileFrom(document.elementFromPoint(x, y));
  }

  function setSelected(tile, on, { quiet = false } = {}) {
    const id = tile.getAttribute(ID_ATTR);
    if (!id) return;
    if (on) {
      if (!state.tray.has(id)) {
        state.tray.set(id, buildItem(id, pinIdOf(tile), tile, mainMedia(tile)));
      }
      tile.setAttribute(SEL_ATTR, '');
    } else {
      state.tray.delete(id);
      tile.removeAttribute(SEL_ATTR);
    }
    if (!quiet) {
      persist();
      render();
    }
  }

  function selectAllLoaded() {
    scan();
    const tiles = [...document.querySelectorAll(`[${ID_ATTR}]`)];
    const allSelected = tiles.length && tiles.every((t) => state.tray.has(t.getAttribute(ID_ATTR)));
    tiles.forEach((t) => setSelected(t, !allSelected, { quiet: true }));
    persist();
    render();
  }

  function clearTray() {
    state.tray.clear();
    document.querySelectorAll(`[${SEL_ATTR}]`).forEach((t) => t.removeAttribute(SEL_ATTR));
    persist();
    render();
  }

  // On a pin's own page (/pin/123/): add the big pin itself.
  function closeupPinId() {
    const m = location.pathname.match(/^\/pin\/([^/?#]+)/);
    return m ? m[1] : null;
  }

  function toggleCloseupPin() {
    const pinId = closeupPinId();
    if (!pinId) return;
    if (state.tray.has(pinId)) {
      state.tray.delete(pinId);
    } else {
      const media = mainMedia(document.body, { skipGrid: true });
      if (!media) {
        flash('Couldn’t find this pin’s image', 'warn');
        return;
      }
      const scope = media.closest('[data-test-id*="closeup" i]') || media.parentElement.parentElement || document.body;
      state.tray.set(pinId, buildItem(pinId, pinId, scope, media));
    }
    document.querySelectorAll(`[${ID_ATTR}="${CSS.escape(pinId)}"]`).forEach((t) => decorate(t));
    persist();
    render();
  }

  function setActive(on) {
    if (state.busy && !on) return;
    state.active = on;
    document.documentElement.classList.toggle('pinpick-on', on);
    if (on) scan();
    else {
      drag = null;
      stopPreview();
    }
    render();
  }

  // ---------------------------------------------------------------------------
  // Hover preview: in select mode the overlay keeps Pinterest from seeing the mouse,
  // so Pinpick plays the hovered video itself (muted, looping, same file it would download).
  // ---------------------------------------------------------------------------
  const previewCache = new Map(); // tile id -> URL known to play | null (nothing playable)
  let preview = null; // { tile, video, timer, askedWorker }

  // Preview files addressed straight from Pinterest's own video link, so a hover needs no lookups:
  //   …/iht/hls/aa/bb/cc/<hash>.m3u8  →  …/iht/hls/aa/bb/cc/<hash>_360w.cmfv  (small, starts fast)
  //   …/mc/hls/…/<hash>.m3u8 (older)  →  …/mc/720p/…/<hash>.mp4
  function directPreviewUrls(videoUrl) {
    if (!videoUrl) return [];
    const u = videoUrl.split('?')[0];
    if (/\.mp4$/i.test(u)) return [u];
    const m = u.match(/^(https:\/\/v\d*\.pinimg\.com\/videos\/)([^/]+)\/hls\/(.+)\.m3u8$/i);
    if (!m) return [];
    const [, base, family, path] = m;
    const cmfv = ['360w', '540w', '240w', '720w'].map((q) => `${base}${family}/hls/${path}_${q}.cmfv`);
    const mp4 = [`${base}${family}/720p/${path}.mp4`];
    return family === 'iht' ? [...cmfv, ...mp4] : [...mp4, ...cmfv];
  }

  function stopPreview() {
    if (!preview) return;
    clearTimeout(preview.timer);
    if (preview.video) {
      preview.video.pause();
      preview.video.removeAttribute('src');
      preview.video.load(); // release the network connection and decoder right away
      preview.video.remove();
    }
    preview = null;
  }

  function pinterestIsPlaying(tile) {
    return [...tile.querySelectorAll(VIDEO_SELECTOR)].some((v) => !v.paused && v.readyState > 2);
  }

  function startPreview(tile) {
    if (preview && preview.tile === tile) return;
    stopPreview();
    if (!isVideoTile(tile)) return;
    const token = { tile, video: null, timer: null, askedWorker: false };
    preview = token;
    // A tiny pause so sweeping the mouse across the grid doesn't start a download per tile.
    token.timer = setTimeout(() => runPreview(token), 40);
  }

  function runPreview(token) {
    const { tile } = token;
    if (preview !== token || !tile.isConnected || pinterestIsPlaying(tile)) return;
    const id = tile.getAttribute(ID_ATTR);
    const cached = previewCache.get(id);
    if (cached === null) return; // known to have nothing playable
    let urls = cached ? [cached] : directPreviewUrls(videoUrlOf(tile));
    const media = mainMedia(tile);
    if (!media) return;

    const v = document.createElement('video');
    v.className = 'pinpick-preview';
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = 'auto';
    mediaBox(media, tile).append(v);
    token.video = v;

    const tryNext = async () => {
      if (preview !== token) return;
      if (!urls.length) {
        // Nothing addressable from the page: ask the background worker to look it up (slower).
        if (token.askedWorker) {
          previewCache.set(id, null);
          return;
        }
        token.askedWorker = true;
        const item = state.tray.get(id) || buildItem(id, pinIdOf(tile), tile, media);
        try {
          const res = await chrome.runtime.sendMessage({ type: 'pinpick:preview', item });
          urls = res && res.url ? [res.url] : [];
        } catch (_) {
          urls = [];
        }
        if (preview !== token) return;
        if (!urls.length) {
          previewCache.set(id, null);
          return;
        }
      }
      v.src = urls.shift();
      v.play().catch(() => {});
    };
    v.addEventListener('error', tryNext);
    v.addEventListener(
      'playing',
      () => {
        v.classList.add('pinpick-playing');
        previewCache.set(id, v.currentSrc);
      },
      { once: true }
    );
    tryNext();
  }

  window.addEventListener(
    'pointerover',
    (e) => {
      if (!state.active || drag || fromToolbar(e)) return;
      const tile = tileFrom(e.target);
      if (tile) startPreview(tile);
      else stopPreview();
    },
    true
  );
  document.addEventListener('pointerleave', stopPreview);

  // Go one level deeper into a pin without losing picks or leaving select mode.
  function openTile(tile) {
    const target =
      tile.querySelector('a[href*="/pin/"]') ||
      (tile.matches('a[href*="/pin/"]') ? tile : null) ||
      tile.querySelector('[role="button"], [role="link"]');
    if (!target) return;
    passThrough = true;
    try {
      target.click();
    } finally {
      passThrough = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Pointer handling: tap to toggle, drag across pins to paint a selection,
  // "Open" chip or ⌘-click to open a pin.
  // ---------------------------------------------------------------------------
  function fromToolbar(e) {
    return e.composedPath().includes(host);
  }

  function isOpenChip(e) {
    return e.composedPath().some((n) => n.classList && n.classList.contains('pinpick-open'));
  }

  function swallow(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  window.addEventListener(
    'pointerdown',
    (e) => {
      if (popOpen() && !fromToolbar(e)) closePop();
      if (cpopOpen() && !fromToolbar(e)) closeCPop();
      if (!state.active || passThrough || e.button !== 0 || fromToolbar(e)) return;
      const tile = tileFrom(e.target);
      if (!tile) return;
      swallow(e);
      if (isOpenChip(e) || e.metaKey || e.ctrlKey) return; // handled on click
      const value = !state.tray.has(tile.getAttribute(ID_ATTR));
      drag = { value, last: tile };
      lastPointer = { x: e.clientX, y: e.clientY };
      setSelected(tile, value);
      requestAnimationFrame(autoScroll);
    },
    true
  );

  function paintAt(x, y) {
    const tile = tileAt(x, y);
    if (tile && tile !== drag.last) {
      drag.last = tile;
      setSelected(tile, drag.value);
    }
  }

  window.addEventListener(
    'pointermove',
    (e) => {
      if (!drag) return;
      lastPointer = { x: e.clientX, y: e.clientY };
      paintAt(e.clientX, e.clientY);
    },
    true
  );

  const endDrag = () => {
    drag = null;
  };
  window.addEventListener('pointerup', endDrag, true);
  window.addEventListener('pointercancel', endDrag, true);
  window.addEventListener('blur', endDrag);

  // While dragging near the top/bottom edge, scroll the page (like Photos does).
  function autoScroll() {
    if (!drag || !lastPointer) return;
    const edge = 90;
    const h = window.innerHeight;
    let dy = 0;
    if (lastPointer.y > h - edge) dy = ((lastPointer.y - (h - edge)) / edge) * 24;
    else if (lastPointer.y < edge) dy = -((edge - lastPointer.y) / edge) * 24;
    if (dy) {
      window.scrollBy(0, dy);
      paintAt(lastPointer.x, lastPointer.y);
    }
    requestAnimationFrame(autoScroll);
  }

  // Swallow Pinterest's own handling on pins while selecting (no opening pins, no Save menus).
  ['click', 'mousedown', 'mouseup', 'dblclick', 'auxclick', 'touchstart', 'touchend'].forEach((type) => {
    window.addEventListener(
      type,
      (e) => {
        if (!state.active || passThrough || fromToolbar(e)) return;
        const tile = tileFrom(e.target);
        if (!tile) return;
        swallow(e);
        if (type === 'click' && (isOpenChip(e) || e.metaKey || e.ctrlKey)) openTile(tile);
      },
      { capture: true, passive: false }
    );
  });
  window.addEventListener(
    'dragstart',
    (e) => {
      if (state.active && tileFrom(e.target)) e.preventDefault();
    },
    true
  );

  window.addEventListener(
    'keydown',
    (e) => {
      const t = (e.composedPath && e.composedPath()[0]) || e.target; // see inside Pinpick's own popover too
      const typing = t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName || ''));
      if (typing || !state.active) return;
      if (e.key === 'Escape') {
        swallow(e);
        setActive(false);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        swallow(e);
        selectAllLoaded();
      } else if (e.key === 'Enter' && state.tray.size) {
        swallow(e);
        download();
      }
    },
    true
  );

  // ---------------------------------------------------------------------------
  // Floating toolbar (shadow DOM so Pinterest's CSS can't touch it)
  // ---------------------------------------------------------------------------
  const host = document.createElement('div');
  host.id = 'pinpick-root';
  host.dataset.version = VERSION;
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483646; left: 0; bottom: 0; width: 0; height: 0;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .wrap { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%);
        font: 500 13px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
        color: #f5f5f7; -webkit-font-smoothing: antialiased; letter-spacing: -0.01em; }
      .bar { position: relative; overflow: hidden; display: flex; align-items: center; gap: 4px; padding: 5px; border-radius: 999px;
        background: rgba(24, 24, 27, .74);
        -webkit-backdrop-filter: blur(28px) saturate(1.7); backdrop-filter: blur(28px) saturate(1.7);
        border: 1px solid rgba(255,255,255,.10);
        box-shadow: 0 14px 44px rgba(0,0,0,.34), 0 2px 8px rgba(0,0,0,.2), inset 0 1px 0 rgba(255,255,255,.07); }
      .bar > :not(.fill) { position: relative; z-index: 1; }

      /* Progress: a soft fill that sweeps across the whole pill */
      .fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; z-index: 0; pointer-events: none; opacity: 0;
        background: linear-gradient(90deg, rgba(10,132,255,.10), rgba(10,132,255,.32));
        transition: width .45s cubic-bezier(.3,.7,.2,1), opacity .4s ease, background .4s ease; }
      .fill::after { content: ""; position: absolute; top: 0; bottom: 0; right: 0; width: 60px;
        background: linear-gradient(90deg, transparent, rgba(255,255,255,.16));
        animation: pp-shimmer 1.1s ease-in-out infinite; }
      .bar.busy .fill { opacity: 1; }
      .bar.finished .fill { opacity: 1; width: 100% !important;
        background: linear-gradient(90deg, rgba(48,209,88,.10), rgba(48,209,88,.28)); }
      .bar.finished .fill::after { display: none; }
      @keyframes pp-shimmer { 0%, 100% { opacity: .2; } 50% { opacity: 1; } }

      button { appearance: none; border: 0; margin: 0; background: transparent; color: inherit; font: inherit;
        height: 34px; padding: 0 14px; border-radius: 999px; cursor: pointer; display: inline-flex;
        align-items: center; gap: 7px; white-space: nowrap;
        transition: background-color .15s ease, color .15s ease, transform .12s ease, opacity .15s ease; }
      button:hover { background: rgba(255,255,255,.09); }
      button:active { transform: scale(.96); }
      button:focus-visible { outline: 2px solid #0A84FF; outline-offset: 1px; }
      button svg { width: 16px; height: 16px; flex: none; }
      .primary { background: #0A84FF; color: #fff; font-weight: 600; }
      .primary:hover { background: #2B95FF; }
      .primary:disabled { background: rgba(255,255,255,.08); color: rgba(255,255,255,.36); cursor: default; transform: none; }
      .added { color: #64D2FF; }
      .count { padding: 0 12px; min-width: 104px; text-align: center; white-space: nowrap; color: rgba(255,255,255,.62);
        font-variant-numeric: tabular-nums; }
      .count b { color: #fff; font-weight: 600; margin-right: 5px; }
      .count.ok { color: #30D158; }
      .count.warn { color: #FF9F0A; }
      .sep { width: 1px; height: 18px; background: rgba(255,255,255,.12); margin: 0 2px; }
      [hidden] { display: none !important; }

      /* Download button while saving: ring + percentage */
      .ring { display: none; width: 18px; height: 18px; transform: rotate(-90deg); }
      .ring circle { fill: none; stroke-width: 2.4; }
      .ring .trk { stroke: rgba(255,255,255,.3); }
      .ring .val { stroke: #fff; stroke-linecap: round; stroke-dasharray: 50.27; stroke-dashoffset: 50.27;
        transition: stroke-dashoffset .45s cubic-bezier(.3,.7,.2,1); }
      .ring.spin { animation: pp-spin .9s linear infinite; }
      .ring.spin .val { stroke-dashoffset: 37.7 !important; }
      @keyframes pp-spin { from { transform: rotate(-90deg); } to { transform: rotate(270deg); } }
      .primary.saving, .primary.saving:disabled { background: #0A84FF; color: #fff; min-width: 86px; justify-content: center;
        box-shadow: 0 0 0 1px rgba(0,0,0,.18), 0 2px 10px rgba(0,0,0,.28), inset 0 1px 0 rgba(255,255,255,.18); }
      .bar.finished .primary:disabled { background: #2C2C2E; color: rgba(255,255,255,.4);
        box-shadow: 0 0 0 1px rgba(0,0,0,.18), inset 0 1px 0 rgba(255,255,255,.06); }
      .primary.saving .ico { display: none; }
      .primary.saving .ring { display: block; }
      .reveal { color: #30D158; font-weight: 600; }
      .icon { width: 34px; padding: 0; justify-content: center; color: rgba(255,255,255,.72); }
      .icon:hover { color: #fff; }

      /* "Also save to a board" chip and its board list */
      .board { padding: 0 10px 0 11px; gap: 6px; color: rgba(255,255,255,.6); max-width: 210px; }
      .board .bname { overflow: hidden; text-overflow: ellipsis; max-width: 150px; }
      .board .chev { width: 12px; height: 12px; opacity: .6; }
      .board .new { font-size: 10.5px; font-weight: 700; letter-spacing: .03em; text-transform: uppercase; padding: 3px 6px 2px;
        border-radius: 999px; background: rgba(255,69,58,.9); color: #fff; line-height: 1; }
      /* Solid fills (not see-through), so the progress sweep passes behind the button, like Download. */
      .board.on { color: #fff; background: #3D1F20; box-shadow: inset 0 1px 0 rgba(255,255,255,.06); }
      .board.on:hover { background: #4F2322; }
      .board.on .pin { color: #FF453A; }
      .board:disabled { cursor: default; transform: none; color: rgba(255,255,255,.45); }
      .board:disabled:hover { background: transparent; }
      .board.on:disabled, .board.on:disabled:hover { background: #2E1F20; color: rgba(255,255,255,.6); }
      .board:disabled .new { opacity: .6; }
      .dest.on { color: #fff; background: #1B2B40; box-shadow: inset 0 1px 0 rgba(255,255,255,.06); }
      .dest.on:hover { background: #22364F; }
      .dest.on .pin { color: #64D2FF; }
      .dest.on:disabled, .dest.on:disabled:hover { background: #1A2230; color: rgba(255,255,255,.6); }
      .row.coll .thumb { background: rgba(100,210,255,.14); color: #64D2FF; }
      .pop { position: absolute; right: 0; bottom: calc(100% + 10px); width: 304px; max-height: min(420px, 70vh);
        display: flex; flex-direction: column; padding: 8px; border-radius: 18px;
        background: rgba(30,30,32,.94); -webkit-backdrop-filter: blur(28px) saturate(1.6); backdrop-filter: blur(28px) saturate(1.6);
        border: 1px solid rgba(255,255,255,.10);
        box-shadow: 0 18px 50px rgba(0,0,0,.42), 0 2px 8px rgba(0,0,0,.24), inset 0 1px 0 rgba(255,255,255,.06);
        transform-origin: 85% 100%; animation: pp-pop .16s cubic-bezier(.2,.8,.2,1); }
      @keyframes pp-pop { from { opacity: 0; transform: translateY(4px) scale(.97); } }
      .pop-head { padding: 6px 8px 8px; font-weight: 600; color: #fff; display: flex; justify-content: space-between; }
      .pop-head small { font-weight: 500; color: rgba(255,255,255,.45); }
      .pop-find { all: unset; box-sizing: border-box; height: 34px; padding: 0 12px; border-radius: 10px; margin: 0 0 6px;
        background: rgba(255,255,255,.08); color: #fff; font: inherit; }
      .pop-find::placeholder { color: rgba(255,255,255,.4); }
      .pop-find:focus { box-shadow: 0 0 0 2px rgba(10,132,255,.7); }
      .pop-list { overflow-y: auto; overscroll-behavior: contain; margin: 0 -2px; padding: 0 2px; }
      .pop-list::-webkit-scrollbar { width: 6px; }
      .pop-list::-webkit-scrollbar-thumb { background: rgba(255,255,255,.18); border-radius: 3px; }
      .pop-label { padding: 10px 8px 4px; font-size: 11px; font-weight: 600; letter-spacing: .02em; color: rgba(255,255,255,.42); text-transform: uppercase; }
      .pop-msg { padding: 14px 10px; color: rgba(255,255,255,.6); line-height: 1.4; white-space: normal; }
      .row { width: 100%; height: 42px; padding: 0 8px; border-radius: 10px; gap: 10px; justify-content: flex-start; font-weight: 500; }
      .row:active { transform: none; }
      .row.hi { background: rgba(255,255,255,.09); }
      .row .thumb { width: 28px; height: 28px; border-radius: 7px; flex: none; object-fit: cover; background: rgba(255,255,255,.1);
        display: inline-flex; align-items: center; justify-content: center; color: rgba(255,255,255,.7); }
      .row .thumb svg { width: 15px; height: 15px; }
      .row .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; text-align: left; }
      .row .lock { width: 13px; height: 13px; opacity: .5; }
      .row .tick { width: 16px; height: 16px; color: #0A84FF; }
      .row.create .thumb { background: rgba(255,69,58,.18); color: #FF453A; }
      .row.off .name { color: rgba(255,255,255,.62); }
      /* "Save picks into": sorting, collections and location in one place */
      .cpop { width: 328px; max-height: min(560px, 82vh); }
      .cpop > :not(.clist) { flex: none; }
      .cpop .pop-label { padding-bottom: 6px; }
      .clist { max-height: 180px; }
      .cpath { margin: 0 0 4px; padding: 0 8px; font-size: 12px; line-height: 1.4; color: rgba(255,255,255,.45); white-space: normal; overflow-wrap: anywhere; }
      .cpath b { color: #64D2FF; font-weight: 600; }
      .seg { display: flex; gap: 2px; padding: 3px; border-radius: 11px; background: rgba(255,255,255,.07); }
      .seg button { flex: 1 1 auto; min-width: 0; height: 28px; padding: 0 9px; border-radius: 8px; justify-content: center;
        font-size: 12px; color: rgba(255,255,255,.7); }
      .seg button:hover { color: #fff; background: rgba(255,255,255,.06); }
      .seg button.sel { color: #fff; background: rgba(255,255,255,.17); box-shadow: 0 1px 3px rgba(0,0,0,.25); }
      .seg .t { overflow: hidden; text-overflow: ellipsis; }
      .places button { flex: 1 1 0; }
      .cnote { padding: 7px 8px 0; font-size: 11.5px; line-height: 1.4; color: rgba(255,255,255,.45); white-space: normal; }
      .cnote.warn { color: #FF9F0A; }
      .pop-head .link { height: 24px; margin: -5px -6px -5px 0; padding: 0 9px; font-size: 12px; font-weight: 500; color: rgba(255,255,255,.55); }
      .pop-head .link:hover { color: #fff; }
      .pop-head .link svg { width: 13px; height: 13px; }
      .tog { width: 100%; height: 32px; padding: 0 8px; border-radius: 9px; justify-content: space-between; font-size: 12px; color: rgba(255,255,255,.75); }
      .tog:active { transform: none; }
      .tog i { width: 30px; height: 18px; border-radius: 999px; background: rgba(255,255,255,.18); position: relative; flex: none; transition: background-color .15s ease; }
      .tog i::after { content: ""; position: absolute; left: 2px; top: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform .15s ease; }
      .tog[aria-checked="true"] i { background: #30D158; }
      .tog[aria-checked="true"] i::after { transform: translateX(12px); }
      .togs { flex: none; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,.08); }
      .pop-foot { padding: 8px 8px 2px; font-size: 11px; line-height: 1.35; color: rgba(255,255,255,.38); white-space: normal; }

      .hint { position: absolute; bottom: calc(100% + 10px); left: 50%; transform: translateX(-50%);
        font-size: 11.5px; color: rgba(255,255,255,.85); background: rgba(24,24,27,.74);
        -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px);
        border: 1px solid rgba(255,255,255,.08); padding: 7px 11px; border-radius: 999px; white-space: nowrap;
        opacity: 0; transition: opacity .25s ease; pointer-events: none; }
      .hint.show { opacity: 1; }
    </style>
    <div class="wrap">
      <div class="hint">Tap to pick · drag across to pick many · ⌘-click or “Open” to go deeper · Esc to exit</div>
      <div class="bar" role="toolbar" aria-label="Pinpick">
        <div class="fill"></div>
        <button data-act="start" title="Select pins (⌥⇧S)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16.2 9.5"/></svg>
          <span>Select</span>
        </button>
        <button data-act="done">Done</button>
        <div class="sep" data-part="sep1"></div>
        <div class="count" aria-live="polite">Select pins</div>
        <div class="sep" data-part="sep2"></div>
        <button data-act="addpin" title="Add the pin on this page">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          <span>Add this pin</span>
        </button>
        <button data-act="all" title="Select every loaded pin (⌘A)">Select all</button>
        <button data-act="clear" title="Empty your picks">Clear</button>
        <button data-act="folder" class="icon" title="Open your Pinterest Pins folder" aria-label="Open your Pinterest Pins folder">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
        </button>
        <button data-act="reveal" class="reveal" hidden title="Show the files in Finder">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          <span class="rlabel">Show in Finder</span>
        </button>
        <button data-act="dest" class="board dest" hidden title="Where these picks go" aria-haspopup="dialog">
          <svg class="pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          <span class="bname">Pins</span>
          <svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 14l5-5 5 5"/></svg>
        </button>
        <button data-act="board" class="board" hidden title="Also save your picks to a Pinterest board" aria-haspopup="dialog">
          <svg class="pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>
          <span class="bname">Board</span>
          <span class="new" hidden>new</span>
          <svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 14l5-5 5 5"/></svg>
        </button>
        <button data-act="download" class="primary" disabled>
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="M7 10.5l5 5 5-5"/><path d="M5 19.5h14"/></svg>
          <svg class="ring" viewBox="0 0 20 20"><circle class="trk" cx="10" cy="10" r="8"/><circle class="val" cx="10" cy="10" r="8"/></svg>
          <span>Download</span>
        </button>
      </div>
      <div class="pop" hidden role="dialog" aria-label="Also save to a Pinterest board">
        <div class="pop-head">Also save to Pinterest <small class="pop-n"></small></div>
        <input class="pop-find" type="text" placeholder="Find or make a board" spellcheck="false" autocomplete="off">
        <div class="pop-list" role="listbox"></div>
        <div class="togs">
          <button class="tog" role="switch" data-pref="boardSecret">Make new boards secret<i></i></button>
          <button class="tog" role="switch" data-pref="boardAuto">Use the board named like my search<i></i></button>
        </div>
      </div>
      <div class="pop cpop" hidden role="dialog" aria-label="Where picks go">
        <div class="pop-head">Save picks into
          <button class="link" data-act="settings" title="Open all of Pinpick's settings">All settings</button>
        </div>
        <div class="cpath"></div>
        <div class="pop-label">Sort by</div>
        <div class="seg layouts" role="group" aria-label="Sort by"></div>
        <div class="pop-label">Or collect into</div>
        <input class="pop-find cfind" type="text" placeholder="New or find a collection" spellcheck="false" autocomplete="off">
        <div class="pop-list clist" role="listbox"></div>
        <div class="pop-label">Location</div>
        <div class="seg places" role="group" aria-label="Location"></div>
        <div class="cnote"></div>
      </div>
    </div>`;
  (document.body || document.documentElement).appendChild(host);

  const $ = (sel) => root.querySelector(sel);
  const bar = $('.bar');
  const fill = $('.fill');
  const countEl = $('.count');
  const hintEl = $('.hint');
  const btn = {
    start: $('[data-act="start"]'),
    done: $('[data-act="done"]'),
    addpin: $('[data-act="addpin"]'),
    all: $('[data-act="all"]'),
    clear: $('[data-act="clear"]'),
    reveal: $('[data-act="reveal"]'),
    folder: $('[data-act="folder"]'),
    download: $('[data-act="download"]'),
    board: $('[data-act="board"]'),
    dest: $('[data-act="dest"]'),
  };
  const sep1 = $('[data-part="sep1"]');
  const sep2 = $('[data-part="sep2"]');
  const dlLabel = btn.download.querySelector('span');
  const ring = btn.download.querySelector('.ring');
  const ringVal = btn.download.querySelector('.ring .val');
  const addLabel = btn.addpin.querySelector('span');
  let revealTimer = null;
  let lastSavedId = null;

  function runAct(act, how = 'click') {
    if (act === 'start') {
      setActive(true);
      hintEl.classList.add('show');
      setTimeout(() => hintEl.classList.remove('show'), 3600);
    } else if (act === 'done') setActive(false);
    else if (act === 'all') selectAllLoaded();
    else if (act === 'clear') clearTray();
    else if (act === 'addpin') toggleCloseupPin();
    else if (act === 'reveal' || act === 'folder') {
      chrome.runtime
        .sendMessage({
          type: 'pinpick:reveal',
          downloadId: act === 'reveal' ? lastSavedId : null,
          from: act,
          how,
          pageFocused: document.hasFocus(),
        })
        .then((r) => {
          if (!r || r.via !== 'chosen folder' || state.busy) return;
          // A folder picked in settings: the browser can't open it in Finder, so say where it is.
          if (r.permission === 'granted') flash(`Your picks are in <b>${escHtml(r.name)}</b>`, '', 3600);
          else flash(`<b>${escHtml(r.name)}</b> needs your OK again`, 'warn', 3600);
          if (!cpopOpen() && !btn.dest.hidden) openCPop(); // its Location row says why, and switches to Downloads
        })
        .catch(() => {});
    }
    else if (act === 'choosefolder' || act === 'reconnect') {
      chrome.runtime.sendMessage({ type: 'pinpick:settings', section: act === 'reconnect' ? 'reconnect' : 'folder' }).catch(() => {});
    }
    else if (act === 'settings') {
      closeCPop();
      chrome.runtime.sendMessage({ type: 'pinpick:settings' }).catch(() => {});
    }
    else if (act === 'download') download();
    else if (act === 'board') (popOpen() ? closePop() : openPop());
    else if (act === 'dest') (cpopOpen() ? closeCPop() : openCPop());
  }

  // When downloads finish, Dia moves focus away from the page, and the next click only brings
  // focus back (the page never sees it). If that focus-returning click lands on Show in Finder or
  // the folder button, act on it. Only for those two, and only if the pointer moved onto the button
  // in the last 1.5 s, so switching back to Dia with ⌘-Tab never opens Finder by itself.
  const FOCUS_CLICK_ACTS = new Set(['reveal', 'folder']);
  let hovered = null; // { act, at }
  let focusAct = null; // { act, at } of the last click caught this way
  root.addEventListener('pointermove', (e) => {
    const b = e.target.closest && e.target.closest('button[data-act]');
    hovered = b ? { act: b.dataset.act, at: Date.now() } : null;
  });
  root.addEventListener('pointerleave', () => (hovered = null), true);
  host.addEventListener('pointerleave', () => (hovered = null));
  window.addEventListener('focus', () => {
    if (!hovered || !FOCUS_CLICK_ACTS.has(hovered.act) || Date.now() - hovered.at > 1500) return;
    const act = hovered.act;
    const b = btn[act];
    if (!b || b.hidden || !b.matches(':hover')) return;
    focusAct = { act, at: Date.now() };
    // Focus returns on the press. If Finder is asked for now, Dia comes back to the front when it
    // finishes handling that press and covers Finder. So wait for the release (or 400 ms).
    let ran = false;
    const go = () => {
      if (ran) return;
      ran = true;
      window.removeEventListener('pointerup', go, true);
      window.removeEventListener('mouseup', go, true);
      setTimeout(() => runAct(act, 'focus click'), 60);
    };
    window.addEventListener('pointerup', go, true);
    window.addEventListener('mouseup', go, true);
    setTimeout(go, 400);
  });

  root.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    // The same click both returned focus and reached the page: don't do it twice.
    if (focusAct && focusAct.act === b.dataset.act && Date.now() - focusAct.at < 1000) return;
    runAct(b.dataset.act, 'click');
  });

  // Keep the toolbar attached if Pinterest re-renders <body>; track page changes (Pinterest is a single-page app).
  let lastHref = '';
  const ticker = setInterval(() => {
    if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
    if (location.href !== lastHref) {
      lastHref = location.href;
      currentTopic(); // remember the search/board this tab is in
      render();
      if (state.active) scheduleScan();
    }
  }, 500);

  // Retire this copy if a newer version of Pinpick takes over the tab.
  document.addEventListener('pinpick:shutdown', () => {
    state.active = false;
    drag = null;
    stopPreview();
    clearInterval(ticker);
    host.remove();
  });

  function setStatus(html, cls = '') {
    countEl.className = 'count' + (cls ? ' ' + cls : '');
    countEl.innerHTML = html;
  }

  function render() {
    const n = state.tray.size;
    const on = state.active;
    const pinPage = !!closeupPinId();
    const showTray = on || n > 0 || state.busy;

    btn.start.hidden = on;
    btn.done.hidden = !on;
    sep1.hidden = !showTray;
    countEl.hidden = !showTray;
    sep2.hidden = !showTray;
    btn.all.hidden = !on || state.busy;
    btn.clear.hidden = !on || n === 0 || state.busy;
    btn.download.hidden = !showTray;
    btn.addpin.hidden = !pinPage || state.busy;
    btn.dest.hidden = !showTray;
    btn.dest.disabled = state.busy;
    if (showTray) paintDest();
    else closeCPop();
    const chip = showTray && canBoards();
    btn.board.hidden = !chip;
    btn.board.disabled = state.busy;
    if (chip) {
      paintChip();
      if (boardsState.status === 'idle') loadBoards();
    } else closePop();
    if (pinPage) {
      const added = state.tray.has(closeupPinId());
      addLabel.textContent = added ? 'Added' : 'Add this pin';
      btn.addpin.classList.toggle('added', added);
    }

    bar.classList.toggle('busy', state.busy);
    btn.download.classList.toggle('saving', state.busy);
    btn.download.disabled = n === 0 || state.busy;
    btn.done.style.opacity = state.busy ? '.35' : '';
    if (!state.busy) dlLabel.textContent = n > 1 ? `Download ${n}` : 'Download';
    if (!state.busy && !flashTimer) {
      setStatus(n ? `<b>${n}</b>${on ? 'selected' : 'picked'}` : 'Select pins');
    }
  }

  // Progress covers both jobs: files to your Mac, then (if a board is chosen) saves on Pinterest.
  const prog = { done: 0, total: 0, pinDone: 0, pinTotal: 0 };
  function setProgress(done, total) {
    prog.done = done;
    prog.total = total;
    paintProgress();
  }
  function paintProgress() {
    const all = prog.total + prog.pinTotal;
    const p = all ? Math.min(1, (prog.done + prog.pinDone) / all) : 0;
    fill.style.width = `${Math.max(4, p * 100)}%`;
    ring.classList.toggle('spin', prog.done + prog.pinDone === 0);
    ringVal.style.strokeDashoffset = String(50.27 * (1 - p));
    dlLabel.textContent = `${Math.round(p * 100)}%`;
    if (prog.done < prog.total) setStatus(`Saving <b>${Math.min(prog.done + 1, prog.total)}</b>of ${prog.total}`);
    else if (prog.pinDone < prog.pinTotal) setStatus(`To Pinterest <b>${prog.pinDone + 1}</b>of ${prog.pinTotal}`);
    else setStatus(`Finishing…`);
  }

  function flash(html, cls, ms = 3200) {
    clearTimeout(flashTimer);
    setStatus(html, cls);
    countEl.hidden = false;
    flashTimer = setTimeout(() => {
      flashTimer = null;
      render();
    }, ms);
  }

  // The green button after a download: Show in Finder, or another next step.
  const ACTIONS = {
    reveal: ['Show in Finder', 'Show the files in Finder'],
    choosefolder: ['Choose a folder', 'Pick a folder for Pinpick, so picks keep their folders in this browser'],
    reconnect: ['Reconnect folder', 'Let Pinpick use your chosen folder again'],
  };
  function showReveal(ms = 7000, act = 'reveal') {
    clearTimeout(revealTimer);
    btn.reveal.dataset.act = act;
    btn.reveal.querySelector('.rlabel').textContent = ACTIONS[act][0];
    btn.reveal.title = ACTIONS[act][1];
    btn.reveal.hidden = false;
    btn.folder.hidden = true; // Show in Finder does the same job while it's up
    revealTimer = setTimeout(() => {
      btn.reveal.hidden = true;
      btn.folder.hidden = false;
    }, ms);
  }

  // ---------------------------------------------------------------------------
  // Also save to a Pinterest board (boards.js does the talking to Pinterest)
  // ---------------------------------------------------------------------------
  const PB = globalThis.PinpickBoards;
  const CHOICE_KEY = 'pinpickBoardChoice';
  const pop = $('.pop');
  const popList = $('.pop-list');
  const popFind = $('.pop-find');
  const popN = $('.pop-n');
  const chipName = btn.board.querySelector('.bname');
  const chipNew = btn.board.querySelector('.new');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const escHtml = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const shortName = (x, n = 22) => (x.length > n ? x.slice(0, n - 1) + '…' : x);
  let choices = {}; // topic -> { id, name, secret } | { create: true, name } | { off: true }
  let boardPrefs = { boardSecret: true, boardAuto: false };
  let boardsState = { status: 'idle', boards: [], recent: [], error: '', at: 0 }; // idle | loading | ready | error | out
  let popRows = [];
  let popHi = -1;

  // Show the board button when there's something it could save: real pins (logged-out tiles have no
  // pin id), or the page says you're logged in. Pinterest's answer to the board list settles the rest.
  const hasRealPins = () => [...state.tray.values()].some((it) => /^\d+$/.test(String(it.pinId || '')));
  const canBoards = () => !!PB && (PB.loggedIn() === true || hasRealPins() || boardsState.status === 'ready');
  const noteBoards = (detail) => {
    try {
      chrome.runtime.sendMessage({ type: 'pinpick:note', event: 'boards', detail }).catch(() => {});
    } catch (_) {}
  };
  const meaningfulTopic = (t) => !!t && !['Home feed', 'Pins', 'Ideas'].includes(t);

  function choiceFor(topic = currentTopic()) {
    const c = choices[topic];
    if (c) return c.off ? null : c;
    // Optional: start with the board named after the search (it's shown on the chip before anything is saved).
    if (boardPrefs.boardAuto && meaningfulTopic(topic) && boardsState.status === 'ready') {
      const match = PB.exactMatch(boardsState.boards, topic);
      return match ? { ...match, auto: true } : { create: true, name: topic, auto: true };
    }
    return null;
  }

  async function setChoice(topic, c) {
    choices = { ...choices, [topic]: c };
    render();
    try {
      await chrome.storage.local.set({ [CHOICE_KEY]: choices });
    } catch (_) {}
  }

  async function loadBoards({ refresh = false } = {}) {
    if (!PB) return;
    if (boardsState.status === 'loading') return;
    if (boardsState.status === 'ready' && !refresh) return;
    boardsState = { ...boardsState, status: 'loading' };
    if (!pop.hidden) paintPop();
    try {
      const r = await PB.list({ fresh: refresh });
      boardsState = { status: 'ready', boards: r.boards, recent: r.recent, error: '', at: Date.now() };
      noteBoards(`loaded ${r.boards.length} via ${PB.via()} (page says logged in: ${PB.loggedIn()})`);
    } catch (err) {
      const out = err && (err.status === 401 || err.status === 403);
      boardsState = { ...boardsState, status: out ? 'out' : 'error', error: (err && err.message) || String(err) };
      noteBoards(
        `couldn't load via ${PB.via()}: ${(err && err.status) || '-'} ${boardsState.error}${err && err.detail ? ' | ' + err.detail : ''} (page says logged in: ${PB.loggedIn()})`
      );
    }
    render();
    if (!pop.hidden) paintPop();
  }

  function paintChip() {
    const c = choiceFor();
    btn.board.classList.toggle('on', !!c);
    chipName.textContent = c ? c.name : 'Board';
    chipNew.hidden = !(c && c.create);
    const secret = boardPrefs.boardSecret !== false ? 'secret ' : '';
    btn.board.title = !c
      ? 'Also save your picks to a Pinterest board'
      : c.create
        ? `Download also makes a ${secret}board “${c.name}” and saves your picks to it`
        : `Download also saves your picks to “${c.name}” on Pinterest`;
  }

  const PIN_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>';
  const PLUS_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  const OFF_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M6.5 17.5l11-11"/></svg>';
  const LOCK_ICON =
    '<svg class="lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  const TICK_ICON =
    '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  function paintPop() {
    const topic = currentTopic();
    const cur = choiceFor(topic);
    const q = popFind.value.trim();
    paintToggles();
    popRows = [];
    const row = (r, inner, cls = '') => {
      popRows.push(r);
      const i = popRows.length - 1;
      return `<button class="row ${cls}${i === popHi ? ' hi' : ''}" data-row="${i}" role="option">${inner}</button>`;
    };
    const boardRow = (b) =>
      row(
        { kind: 'board', board: b },
        `${b.cover ? `<img class="thumb" src="${escHtml(b.cover)}" alt="">` : `<span class="thumb">${PIN_ICON}</span>`}` +
          `<span class="name">${escHtml(b.name)}</span>${b.secret ? LOCK_ICON : ''}${cur && !cur.create && cur.id === b.id ? TICK_ICON : ''}`
      );
    const createRow = (name) =>
      row(
        { kind: 'create', name },
        `<span class="thumb">${PLUS_ICON}</span><span class="name">Make board “${escHtml(name)}”</span>` +
          `${cur && cur.create && PB.norm(cur.name) === PB.norm(name) ? TICK_ICON : ''}`,
        'create'
      );
    let html = '';
    const st = boardsState.status;
    popN.textContent = st === 'ready' ? `${boardsState.boards.length} boards` : '';
    popFind.hidden = st !== 'ready';
    if (st === 'out') {
      html =
        `<div class="pop-msg">Pinterest didn't share your boards (${escHtml(boardsState.error)}). Log in to Pinterest in this tab, reload, and try again.</div>` +
        row({ kind: 'retry' }, `<span class="thumb">↻</span><span class="name">Try again</span>`);
    } else if (st === 'loading' || st === 'idle') {
      html = `<div class="pop-msg">Loading your boards…</div>`;
    } else if (st === 'error') {
      html = `<div class="pop-msg">Couldn't load your boards: ${escHtml(boardsState.error)}</div>` + row({ kind: 'retry' }, `<span class="thumb">↻</span><span class="name">Try again</span>`);
    } else {
      const boards = boardsState.boards;
      if (q) {
        const nq = PB.norm(q);
        const hits = boards.filter((b) => PB.norm(b.name).includes(nq)).slice(0, 60);
        if (!PB.exactMatch(boards, q)) html += createRow(q);
        html += hits.map(boardRow).join('');
        if (!hits.length && PB.exactMatch(boards, q)) html += boardRow(PB.exactMatch(boards, q));
      } else {
        html += row({ kind: 'off' }, `<span class="thumb">${OFF_ICON}</span><span class="name">Don't save to a board</span>${cur ? '' : TICK_ICON}`, 'off');
        const texts = [...state.tray.values()].map((it) => it.alt || '').filter(Boolean);
        const searchy = meaningfulTopic(topic) ? topic : '';
        const sugg = PB.suggest(boards, { topic: searchy, texts }).slice(0, 4);
        const makeTopic = searchy && !PB.exactMatch(boards, searchy);
        if (sugg.length || makeTopic) {
          html += `<div class="pop-label">Suggested</div>`;
          if (makeTopic) html += createRow(searchy);
          html += sugg.map(boardRow).join('');
        }
        if (cur && cur.create && !(makeTopic && PB.norm(cur.name) === PB.norm(searchy))) html += createRow(cur.name);
        const shown = new Set(sugg.map((b) => b.id));
        const rest = boards.filter((b) => !shown.has(b.id));
        if (rest.length) html += `<div class="pop-label">Your boards</div>` + rest.map(boardRow).join('');
        if (!boards.length && !makeTopic) html += `<div class="pop-msg">No boards yet. Type a name above to make one.</div>`;
      }
    }
    popList.innerHTML = html;
    popList.querySelectorAll('img.thumb').forEach((img) => img.addEventListener('error', () => (img.style.visibility = 'hidden')));
  }

  // The two board settings, right in the list (the settings page has them too).
  function paintToggles() {
    pop.querySelectorAll('.tog').forEach((t) => t.setAttribute('aria-checked', String(boardPrefs[t.dataset.pref] === true)));
  }
  pop.querySelector('.togs').addEventListener('click', async (e) => {
    const t = e.target.closest('.tog');
    if (!t) return;
    const key = t.dataset.pref;
    const value = !boardPrefs[key];
    boardPrefs = { ...boardPrefs, [key]: value };
    paintPop();
    render();
    await patchSettings(() => ({ [key]: value }));
  });

  function popOpen() {
    return !pop.hidden;
  }

  function openPop() {
    closeCPop();
    hintEl.classList.remove('show');
    pop.hidden = false;
    btn.board.setAttribute('aria-expanded', 'true');
    popFind.value = '';
    popHi = -1;
    paintPop();
    popList.scrollTop = 0;
    const stale = boardsState.status === 'ready' && Date.now() - boardsState.at > 5 * 60 * 1000;
    if (boardsState.status !== 'ready' || stale) loadBoards({ refresh: stale || boardsState.status === 'error' });
    setTimeout(() => {
      if (!popFind.hidden) popFind.focus({ preventScroll: true });
    }, 30);
  }

  function closePop() {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.board.setAttribute('aria-expanded', 'false');
    popFind.blur();
  }

  function pickRow(r) {
    if (!r) return;
    const topic = currentTopic();
    if (r.kind === 'retry') return loadBoards({ refresh: true });
    if (r.kind === 'off') setChoice(topic, { off: true });
    else if (r.kind === 'board') setChoice(topic, { id: r.board.id, name: r.board.name, secret: r.board.secret });
    else if (r.kind === 'create') {
      const existing = PB.exactMatch(boardsState.boards, r.name);
      setChoice(topic, existing ? { id: existing.id, name: existing.name, secret: existing.secret } : { create: true, name: r.name });
    }
    closePop();
  }

  popList.addEventListener('click', (e) => {
    const b = e.target.closest('.row');
    if (b) pickRow(popRows[Number(b.dataset.row)]);
  });
  popFind.addEventListener('input', () => {
    popHi = popFind.value.trim() ? 0 : -1;
    paintPop();
  });
  ['keydown', 'keyup', 'keypress'].forEach((type) =>
    pop.addEventListener(type, (e) => {
      e.stopPropagation(); // keep Pinterest's own shortcuts out of the search box
      if (type !== 'keydown') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closePop();
        btn.board.focus({ preventScroll: true });
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!popRows.length) return;
        popHi = (popHi + (e.key === 'ArrowDown' ? 1 : -1) + popRows.length) % popRows.length;
        paintPop();
        popList.querySelector('.row.hi')?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        if (e.target.closest('.togs')) return; // a focused switch handles its own Enter
        e.preventDefault();
        const first = popRows.findIndex((r) => r.kind !== 'off');
        pickRow(popRows[popHi >= 0 ? popHi : Math.max(0, first)]);
      }
    })
  );
  // Clicks elsewhere in the bar close the list (clicks on the page are handled with tile picking).
  root.addEventListener('pointerdown', (e) => {
    if (popOpen() && !e.composedPath().includes(pop) && !e.composedPath().includes(btn.board)) closePop();
  });
  window.addEventListener('pointerdown', (e) => {
    if (popOpen() && !fromToolbar(e)) closePop();
  });

  // ---------------------------------------------------------------------------
  // Where picks go: a folder per search (the usual), or a collection the user named.
  // ---------------------------------------------------------------------------
  let destPrefs = { layout: 'search-date', collection: '', collections: [], prevLayout: '', root: 'Pinterest Pins', place: '' };
  const cpop = $('.cpop');
  const cFind = $('.cfind');
  const cList = $('.clist');
  let cRows = [];
  let cHi = -1;
  const FOLDER_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  // layout -> [button, what it does]
  const LAYOUTS = {
    'search-date': ['Search + day', 'A folder per search and day'],
    search: ['Search', 'A folder per search: new picks join the same folder'],
    date: ['Day', 'A folder per day'],
    none: ['No folders', 'Everything together, no subfolders'],
  };
  const cPath = $('.cpath');
  const cLayouts = $('.layouts');
  const cPlaces = $('.places');
  const cNote = $('.cnote');
  let chosenFolder = { has: false }; // the folder picked in settings: { has, name, permission }
  const isCollection = () => destPrefs.layout === 'collection';
  const collectionName = () => String(destPrefs.collection || '').trim() || 'Collection';
  const usesChosen = () => chosenFolder.has && destPrefs.place !== 'downloads';
  function setDestPrefs(st) {
    st = st || {};
    destPrefs = {
      layout: st.layout || 'search-date',
      collection: st.collection || '',
      collections: Array.isArray(st.collections) ? st.collections : [],
      prevLayout: st.prevLayout || '',
      root: st.root || 'Pinterest Pins',
      place: st.place || '',
    };
  }
  function destLabel() {
    if (isCollection()) return collectionName();
    if (destPrefs.layout === 'date') return today();
    if (destPrefs.layout === 'none') return usesChosen() ? chosenFolder.name : String(destPrefs.root).split('/').pop() || 'Pinterest Pins';
    return currentTopic();
  }
  function paintDest() {
    btn.dest.querySelector('.bname').textContent = destLabel();
    btn.dest.classList.toggle('on', isCollection());
    btn.dest.title = isCollection()
      ? `Saving into your collection “${collectionName()}”. Click to switch.`
      : `${LAYOUTS[destPrefs.layout][1]}. Click to change where picks go.`;
  }
  function cpopOpen() {
    return !cpop.hidden;
  }
  function openCPop() {
    closePop();
    hintEl.classList.remove('show');
    cpop.hidden = false;
    btn.dest.setAttribute('aria-expanded', 'true');
    cFind.value = '';
    cHi = -1;
    paintCPop();
    loadChosenFolder();
    setTimeout(() => cFind.focus({ preventScroll: true }), 30);
  }
  function closeCPop() {
    if (cpop.hidden) return;
    cpop.hidden = true;
    btn.dest.setAttribute('aria-expanded', 'false');
    cFind.blur();
  }
  async function loadChosenFolder() {
    try {
      const f = await chrome.runtime.sendMessage({ type: 'pinpick:chosen-folder' });
      if (f && typeof f.has === 'boolean') chosenFolder = f;
    } catch (_) {
      return;
    }
    if (cpopOpen()) paintCPop();
    if (!btn.dest.hidden) paintDest();
  }

  function paintCPop() {
    const seg = (key, on, label, title) =>
      `<button data-key="${key}" class="${on ? 'sel' : ''}" aria-pressed="${on}" title="${escHtml(title)}"><span class="t">${escHtml(label)}</span></button>`;

    // The exact folder the next download goes to.
    const layout = destPrefs.layout;
    const folder = { collection: collectionName(), 'search-date': `${currentTopic()} ${today()}`, search: currentTopic(), date: today(), none: '' }[layout];
    const base = usesChosen() ? [chosenFolder.name] : ['Downloads', ...String(destPrefs.root).split('/').filter(Boolean)];
    const parts = folder ? [...base, folder] : base;
    cPath.innerHTML = parts.map((x, i) => (i === parts.length - 1 ? `<b>${escHtml(x)}</b>` : escHtml(x))).join(' › ');

    cLayouts.innerHTML = Object.entries(LAYOUTS).map(([k, [label, title]]) => seg(k, k === layout, label, title)).join('');
    cPlaces.innerHTML =
      seg('downloads', !usesChosen(), 'Downloads', "Your browser's download folder") +
      (chosenFolder.has
        ? seg('chosen', usesChosen(), chosenFolder.name, `The folder you chose: ${chosenFolder.name}`)
        : seg('choose', false, 'Choose a folder…', 'Pick any folder, like one in Pictures or iCloud Drive'));
    const needsOk = usesChosen() && chosenFolder.permission !== 'granted';
    cNote.classList.toggle('warn', needsOk);
    cNote.textContent = needsOk
      ? 'Your browser wants your OK to use this folder again. Click it above. Until then, picks go to Downloads.'
      : usesChosen()
        ? "Browsers can't open a folder you chose. For Show in Finder, switch to Downloads."
        : 'Show in Finder works after every download.';

    const q = cFind.value.trim();
    const cur = isCollection() ? collectionName() : '';
    const recent = [];
    [destPrefs.collection, ...destPrefs.collections].forEach((c) => {
      const n = String(c || '').trim();
      if (n && !recent.some((r) => r.toLowerCase() === n.toLowerCase())) recent.push(n);
    });
    cRows = [];
    const row = (name, icon, label) => {
      cRows.push(name);
      const i = cRows.length - 1;
      return `<button class="row coll${i === cHi ? ' hi' : ''}" data-row="${i}" role="option"><span class="thumb">${icon}</span><span class="name">${label}</span>${name === cur ? TICK_ICON : ''}</button>`;
    };
    let html = '';
    if (q && !recent.some((c) => c.toLowerCase() === q.toLowerCase())) html += row(q, PLUS_ICON, `New collection “${escHtml(q)}”`);
    html += recent.filter((c) => c.toLowerCase().includes(q.toLowerCase())).map((c) => row(c, FOLDER_ICON, escHtml(c))).join('');
    cList.innerHTML = html || `<div class="cnote">Type a name to gather picks from any search into one folder, like an offline board.</div>`;
  }

  // Change some settings without touching the rest. change(current) returns the new values.
  async function patchSettings(change) {
    try {
      const st = (await chrome.storage.local.get('pinpickSettings')).pinpickSettings || {};
      const next = { ...st, ...change(st) };
      await chrome.storage.local.set({ pinpickSettings: next });
      setDestPrefs(next);
      render();
      if (cpopOpen()) paintCPop();
      return true;
    } catch (_) {
      return false; // the extension was updated; the page needs a reload
    }
  }

  async function pickCollection(raw) {
    const name = String(raw || '').trim().slice(0, 60);
    if (!name) return;
    closeCPop();
    const ok = await patchSettings((st) => ({
      ...(st.layout !== 'collection' ? { prevLayout: st.layout || 'search-date' } : {}),
      layout: 'collection',
      collection: name,
      collections: [name, ...(st.collections || []).filter((c) => String(c).toLowerCase() !== name.toLowerCase())].slice(0, 12),
    }));
    if (ok) flash(`Collecting into <b>${escHtml(name)}</b>`, 'ok', 2200);
  }
  // Sorting and location change in place: the menu stays open and its path line shows the result.
  cLayouts.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) patchSettings(() => ({ layout: b.dataset.key }));
  });
  cPlaces.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const key = b.dataset.key;
    if (key === 'choose') return runAct('choosefolder');
    await patchSettings(() => ({ place: key }));
    if (key === 'chosen' && chosenFolder.permission !== 'granted') runAct('reconnect');
  });
  cList.addEventListener('click', (e) => {
    const b = e.target.closest('.row');
    if (b) pickCollection(cRows[Number(b.dataset.row)]);
  });
  cFind.addEventListener('input', () => {
    cHi = cFind.value.trim() ? 0 : -1;
    paintCPop();
  });
  ['keydown', 'keyup', 'keypress'].forEach((type) =>
    cpop.addEventListener(type, (e) => {
      e.stopPropagation(); // keep Pinterest's shortcuts out of the name box
      if (type !== 'keydown') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeCPop();
        btn.dest.focus({ preventScroll: true });
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!cRows.length) return;
        cHi = (cHi + (e.key === 'ArrowDown' ? 1 : -1) + cRows.length) % cRows.length;
        paintCPop();
        cList.querySelector('.row.hi')?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        if (e.target !== cFind) return; // a focused button handles its own Enter
        e.preventDefault();
        if (cHi >= 0) pickCollection(cRows[cHi]);
        else if (cFind.value.trim()) pickCollection(cRows[0]);
      }
    })
  );
  root.addEventListener('pointerdown', (e) => {
    if (cpopOpen() && !e.composedPath().includes(cpop) && !e.composedPath().includes(btn.dest)) closeCPop();
  });

  try {
    chrome.storage.local.get([CHOICE_KEY, 'pinpickSettings']).then((r) => {
      choices = r[CHOICE_KEY] || {};
      const st = r.pinpickSettings || {};
      boardPrefs = { boardSecret: st.boardSecret !== false, boardAuto: st.boardAuto === true };
      setDestPrefs(st);
      render();
      loadChosenFolder();
    });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch[CHOICE_KEY]) choices = ch[CHOICE_KEY].newValue || {};
      if (ch.pinpickSettings) {
        const st = ch.pinpickSettings.newValue || {};
        boardPrefs = { boardSecret: st.boardSecret !== false, boardAuto: st.boardAuto === true };
        setDestPrefs(st);
        loadChosenFolder();
        if (popOpen()) paintPop();
      }
      if (ch[CHOICE_KEY] || ch.pinpickSettings) render();
    });
  } catch (_) {}

  // Save picks to the chosen board one at a time, spaced out like a person would, stopping at the
  // first thing Pinterest refuses (so a problem shows up on the first pin, not the fiftieth).
  async function saveToBoard(choice, topic, items) {
    const out = { saved: 0, total: items.length, board: choice, error: '' };
    try {
      if (choice.create) {
        const existing = boardsState.status === 'ready' && PB.exactMatch(boardsState.boards, choice.name);
        out.board = existing || (await PB.create(choice.name, { secret: boardPrefs.boardSecret !== false }));
        if (!existing) boardsState.boards = [out.board, ...boardsState.boards];
        // From now on this search saves to that board instead of making another one.
        await setChoice(topic, { id: out.board.id, name: out.board.name, secret: out.board.secret });
      }
    } catch (err) {
      out.error = (err && err.message) || String(err);
      return out;
    }
    const attempt = async (it) => {
      try {
        await PB.save(it.pinId, out.board.id);
      } catch (err) {
        if (!err || err.status !== 429) throw err;
        await sleep(12000); // Pinterest asked to slow down: wait, then try that pin once more
        await PB.save(it.pinId, out.board.id);
      }
    };
    for (let i = 0; i < items.length; i++) {
      if (i) await sleep(1100 + Math.random() * 900);
      try {
        await attempt(items[i]);
      } catch (err) {
        out.error = (err && err.message) || String(err);
        break;
      }
      out.saved++;
      const t = state.tray.get(items[i].id);
      if (t) t.savedTo = out.board.id;
      prog.pinDone = out.saved;
      if (state.busy) paintProgress();
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Download
  // ---------------------------------------------------------------------------
  // Pins picked without a title (or by an older Pinpick): ask Pinterest, a few at a time, briefly.
  async function fillTitles(items) {
    if (!PB || !PB.pinTitle || PB.loggedIn() !== true) return;
    const missing = items.filter((it) => !it.title && /^\d+$/.test(String(it.pinId || '')));
    if (!missing.length) return;
    setStatus('Getting names…');
    const until = Date.now() + 8000;
    const worker = async () => {
      while (missing.length && Date.now() < until) {
        const it = missing.shift();
        it.title = await Promise.race([PB.pinTitle(it.pinId), new Promise((r) => setTimeout(() => r(''), 4000))]);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  async function download() {
    const items = [...state.tray.values()];
    if (!items.length || state.busy) return;
    const topic = currentTopic();
    const choice = canBoards() ? choiceFor(topic) : null;
    // Only real pins can be saved to a board, and not twice to the same one.
    const pinItems = choice
      ? items.filter((it) => /^\d+$/.test(String(it.pinId || '')) && !(choice.id && it.savedTo === choice.id))
      : [];
    closePop();
    state.busy = true;
    clearTimeout(flashTimer);
    flashTimer = null;
    countEl.title = '';
    btn.reveal.hidden = true;
    btn.folder.hidden = false;
    bar.classList.remove('finished');
    render();
    prog.pinDone = 0;
    prog.pinTotal = pinItems.length;
    setProgress(0, items.length);

    await fillTitles(items);
    const toBoard = pinItems.length ? saveToBoard(choice, topic, pinItems) : Promise.resolve(null);
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'pinpick:download', items });
    } catch (err) {
      res = { ok: false, error: String((err && err.message) || err) };
    }
    const pins = await toBoard;
    state.busy = false;
    prog.pinTotal = 0;

    let pinNote = '';
    let pinWarn = false;
    if (pins) {
      const name = shortName(pins.board.name);
      if (pins.saved === pins.total) pinNote = ` · ${pins.saved} → ${escHtml(name)}`;
      else {
        pinWarn = true;
        pinNote = pins.saved ? ` · ${pins.saved} of ${pins.total} → ${escHtml(name)}` : ` · not saved to Pinterest`;
        countEl.title = `Pinterest: ${pins.error}`;
      }
      try {
        chrome.runtime
          .sendMessage({
            type: 'pinpick:note',
            event: 'pinterest board',
            detail: `${pins.saved} of ${pins.total}${choice.create ? ' (new board)' : ''}${pins.error ? ' · stopped: ' + pins.error : ''}`,
          })
          .catch(() => {});
      } catch (_) {}
    }

    try {
      if (!res || !res.ok) throw new Error((res && res.error) || 'No response');
      // Remove what was saved (keep anything picked in another tab meanwhile).
      items.forEach((it) => state.tray.delete(it.id));
      loadTray([...state.tray.values()]);
      persist();

      bar.classList.add('finished');
      setTimeout(() => {
        bar.classList.remove('finished');
        fill.style.width = '0';
      }, 1600);

      const k = res.kinds || {};
      const extras = [];
      if (k.video) extras.push(`${k.video} video${k.video > 1 ? 's' : ''}`);
      if (k.gif) extras.push(`${k.gif} GIF${k.gif > 1 ? 's' : ''}`);
      const detail = extras.length ? ` · ${extras.join(', ')}` : '';
      // Keep the message and Show in Finder up for the same time, so nothing shifts under the cursor.
      const hold = res.saved ? 10000 : 6000;
      if (res.failed) flash(`Saved ${res.saved}${detail} · ${res.failed} failed${pinNote}`, 'warn', hold);
      else if (k.still) flash(`Saved ${res.saved}${detail} · ${k.still} as still${pinNote}`, 'warn', hold);
      else if (res.silent) flash(`Saved ${res.saved}${detail} · ${res.silent} without sound${pinNote}`, 'warn', hold);
      else if (pinWarn) flash(`Saved ${res.saved}${detail}${pinNote}`, 'warn', hold);
      else if (res.folderNeedsOk) {
        flash(`Saved ${res.saved}${detail}${pinNote} · to Downloads`, 'warn', hold);
        countEl.title = `Pinpick needs your OK to use “${res.folder}” again (browsers ask after a restart), so these went to Downloads. Reconnect it and the next ones go there.`;
      } else if (res.flatNew) {
        flash(`Saved ${res.saved}${detail}${pinNote} · straight to Downloads`, 'warn', hold);
        countEl.title =
          "This browser saves every download straight into its download folder and skips the folders Pinpick asks for. Pinpick now names files after their search (\"ui animation 2026-12-18 – 01_….jpg\") so each batch stays together. Or choose a folder for Pinpick and it keeps real folders.";
      } else if (res.inFolder) {
        const where = (res.folderPath || res.folder || '').split('/').slice(-2).join(' › ');
        flash(`Saved ${res.saved}${detail}${pinNote} → ${escHtml(where)} ✓`, 'ok', hold);
        countEl.title = `In your folder: ${res.folderPath || res.folder}`;
      }
      else flash(`Saved ${res.saved}${detail}${pinNote} ✓`, 'ok', hold);
      lastSavedId = res.lastDownloadId ?? null;
      // The next step: reconnect the folder, offer one where folders get dropped, or Show in Finder.
      if (res.folderNeedsOk) showReveal(hold, 'reconnect');
      else if (res.flat && !res.folder) showReveal(hold, 'choosefolder');
      else if (res.saved && lastSavedId != null) showReveal(hold);
    } catch (err) {
      fill.style.width = '0';
      console.warn('Pinpick:', err);
      persist(); // keeps which picks already reached the board, so a retry doesn't save them twice
      const msg = /context invalidated/i.test(String(err)) ? 'Pinpick updated: reload the page' : 'Download failed';
      flash(`${msg}${pinNote}`, 'warn', 6000);
      render();
    }
  }

  // ---------------------------------------------------------------------------
  // Messages from the extension
  // ---------------------------------------------------------------------------
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'pinpick:toggle') setActive(!state.active);
    else if (msg.type === 'pinpick:progress' && state.busy) setProgress(msg.done, msg.total);
  });

  try {
    chrome.runtime.sendMessage({ type: 'pinpick:hello', version: VERSION }).catch(() => {});
  } catch (_) {}
  currentTopic();
  render();
})();
