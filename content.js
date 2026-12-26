// Pinpick content script: iPhone-Photos-style select mode, with a pick tray that survives
// navigation, reloads and tabs. The same on every site; what differs is in sites/.
(() => {
  'use strict';
  const S = globalThis.PinpickSite; // sites/pinterest.js, sites/x.js or sites/instagram.js
  if (!S) return;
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
  document.querySelectorAll('.pinpick-veil, .pinpick-mark, .pinpick-open, .pinpick-sound, .pinpick-saved, .pinpick-preview').forEach((el) => el.remove());
  document.querySelectorAll('[data-pinpick-saved]').forEach((el) => {
    el.removeAttribute('data-pinpick-saved');
    delete el.dataset.pinpickSavedWhere;
  });

  const ID_ATTR = 'data-pinpick-id';
  const SEL_ATTR = 'data-pinpick-sel';
  const SAVED_ATTR = 'data-pinpick-saved';
  const VIDEO_SELECTOR = 'video:not(.pinpick-preview)';
  const STORE_KEY = 'pinpickTray';
  const TOPIC_KEY = 'pinpick:topic';
  const SAVED_INDEX_KEY = (globalThis.PinpickDedupe && PinpickDedupe.STORAGE_KEY) || 'pinpickSavedIndex';
  let savedIndex = {};
  let savedIndexSeen = false;

  const SITE_NAMES = { pinterest: 'Pinterest', x: 'X', instagram: 'Instagram', youtube: 'YouTube' };
  const siteOf = (it) => it.site || 'pinterest'; // picks from before other sites were added

  const state = {
    active: false,
    busy: false,
    stopping: false,
    tray: new Map(), // id -> item, in pick order. Persisted to chrome.storage.local.
  };
  let drag = null; // { value, last }
  let lastPointer = null;
  let flashTimer = null;
  let passThrough = false; // lets our own programmatic "open pin" clicks reach the site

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
      opacity: 0; transform: scale(.92);
      transition: opacity .13s cubic-bezier(0.23, 1, 0.32, 1), transform .13s cubic-bezier(0.23, 1, 0.32, 1), background-color .13s ease; }
    .pinpick-mark svg { width: 14px; height: 14px; opacity: 0; transform: scale(.92);
      transition: opacity .13s cubic-bezier(0.23, 1, 0.32, 1), transform .13s cubic-bezier(0.23, 1, 0.32, 1); }
    .pinpick-open { right: 8px; bottom: 8px; height: 26px; padding: 0 10px 0 8px; border-radius: 999px;
      display: none; align-items: center; gap: 4px; border: 1px solid rgba(255,255,255,.16);
      background: rgba(20,20,22,.84);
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
    .pinpick-sound { position: absolute !important; z-index: 40 !important; pointer-events: none !important; left: 8px; top: 10px; max-width: calc(100% - 56px);
      display: none; align-items: center; gap: 5px; height: 26px; padding: 0 10px 0 8px; border-radius: 999px; box-sizing: border-box;
      background: rgba(20,20,22,.84); border: 1px solid rgba(255,255,255,.16);
      color: #fff; font: 600 11.5px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; }
    .pinpick-sound span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.3; }
    .pinpick-sound svg { width: 12px; height: 12px; flex: none; }
    .pinpick-sound.hot { color: #FFB340; }
    html.pinpick-on .pinpick-sound { display: inline-flex; }
    .pinpick-saved { position: absolute !important; top: 10px; left: 10px; z-index: 41 !important;
      pointer-events: none !important; display: inline-flex; align-items: center; gap: 4px;
      padding: 4px 8px; border-radius: 999px; box-sizing: border-box;
      background: rgba(24,24,27,.82); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
      border: 1px solid rgba(255,255,255,.14); color: #f5f5f7;
      font: 600 11px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
      letter-spacing: -0.01em; opacity: 0; transition: opacity .15s ease; }
    .pinpick-saved svg { width: 11px; height: 11px; flex: none; color: #30D158; }
    .pinpick-saved.pinpick-missing { background: rgba(24,24,27,.66); border-color: rgba(255,255,255,.10); color: #A1A1AA; }
    .pinpick-saved.pinpick-missing svg { color: #FF9F0A; }
    html.pinpick-on [${SAVED_ATTR}] .pinpick-saved { opacity: 1; }
    html.pinpick-on [${SAVED_ATTR}] .pinpick-saved.pinpick-missing { opacity: .78; }
    html.pinpick-on [${SAVED_ATTR}] .pinpick-sound { top: 38px; }
    @keyframes pinpick-dup-pulse {
      0% { transform: scale(1); box-shadow: 0 0 0 0 rgba(48,209,88,.55); }
      45% { transform: scale(1.1); box-shadow: 0 0 0 5px rgba(48,209,88,.22); border-color: rgba(48,209,88,.75); }
      100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(48,209,88,0); }
    }
    .pinpick-saved.pinpick-dup-pulse { animation: pinpick-dup-pulse .36s cubic-bezier(0.23, 1, 0.32, 1); }
    .pinpick-preview { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important;
      object-fit: cover; z-index: 39 !important; pointer-events: none !important; border-radius: inherit;
      opacity: 0; transition: opacity .2s ease; background: transparent; }
    .pinpick-preview.pinpick-playing { opacity: 1; }
    @media (prefers-reduced-motion: reduce) {
      .pinpick-veil, .pinpick-mark, .pinpick-mark svg, .pinpick-open, .pinpick-saved, .pinpick-preview {
        transition-duration: .01ms !important;
      }
      .pinpick-mark, .pinpick-mark svg { transform: none !important; }
      .pinpick-saved.pinpick-dup-pulse { animation: none !important; }
    }
  ` + (S.selectStyle || '');
  document.documentElement.appendChild(pageStyle);

  const CHECK_SVG =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const SAVED_CHECK_SVG =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const OPEN_SVG =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M9 7h8v8"/></svg>';

  const NOTE_SVG =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';

  // ---------------------------------------------------------------------------
  // Where picks get filed: the search / board you came from. Pin pages inherit it,
  // so going deeper from "ui animation" still files under "ui animation".
  // ---------------------------------------------------------------------------
  function currentTopic() {
    const t = S.topicFromUrl(location.href);
    try {
      if (t) sessionStorage.setItem(TOPIC_KEY, t);
      return t || sessionStorage.getItem(TOPIC_KEY) || S.noTopic || 'Pins';
    } catch (_) {
      return t || S.noTopic || 'Pins';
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
  // Largest picture or video in an element. Video pins often have no <img> at all — only a <video>.
  function mainMedia(scope, { skipGrid = false } = {}) {
    let best = null;
    let bestArea = 0;
    scope.querySelectorAll(S.mediaSelector).forEach((el) => {
      if (skipGrid && S.inGrid(el)) return;
      if (host.contains(el)) return;
      if (!S.isMedia(el)) return;
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    });
    return bestArea >= 50 * 50 ? best : null;
  }

  // The element that exactly wraps the picture, so the check mark sits on the image, not the caption.
  function mediaBox(media, tile) {
    const ih = media.getBoundingClientRect().height;
    let box = media.parentElement;
    let el = box;
    while (el && el !== tile) {
      if (el.getBoundingClientRect().height > ih + 6) break;
      if (getComputedStyle(el).display !== 'inline') box = el; // marks can't be placed inside an inline link
      el = el.parentElement;
    }
    return box || tile;
  }

  function buildItem(id, scope, media, pageId) {
    return {
      id,
      site: S.id,
      ...S.describe(scope, media, pageId),
      topic: currentTopic(),
      page: location.href, // to find it again from the list of picks
      day: today(),
      folder: `${currentTopic()} ${today()}`, // kept for picks saved by older versions
    };
  }

  function whereOf(rec) {
    return globalThis.PinpickDedupe
      ? PinpickDedupe.whereLabel(rec)
      : ((rec && (rec.folder || rec.file)) || 'your Pinpick folder');
  }

  function hasSavedIndex() {
    for (const _ in savedIndex) return true;
    return false;
  }

  function savedRecordForItem(item) {
    if (!item || !globalThis.PinpickDedupe || !hasSavedIndex()) return null;
    return PinpickDedupe.find(savedIndex, item, { ytFormat: destPrefs.ytFormat });
  }

  function savedRecordForTile(tile) {
    if (!tile || !globalThis.PinpickDedupe || !hasSavedIndex()) return null;
    const id = tile.getAttribute(ID_ATTR) || S.tileId(tile);
    if (!id) return null;
    const opts = { ytFormat: destPrefs.ytFormat, wholePost: true };
    const pinId = S.id === 'pinterest' && /^\d+$/.test(id) ? id : null;
    const byId = PinpickDedupe.find(savedIndex, { id, site: S.id, pinId }, opts);
    if (byId) return byId;
    const media = mainMedia(tile) || (S.id === 'pinterest' ? tile.querySelector('img[src*="pinimg.com"]') : null);
    const src = media
      ? (media.tagName === 'VIDEO' ? media.getAttribute('poster') || media.currentSrc || media.src : media.currentSrc || media.src) || ''
      : '';
    const linkEl = tile.matches('a[href]')
      ? tile
      : tile.querySelector('a[href*="/pin/"], a[href*="/p/"], a[href*="/reel/"], a[href*="watch?v="], a[href*="/shorts/"], a[href*="/status/"], a[href]') ||
        tile.closest('a[href]');
    return PinpickDedupe.find(savedIndex, { id, site: S.id, pinId, src, link: linkEl ? linkEl.href : '' }, opts);
  }

  function savedRecordForPage() {
    if (!globalThis.PinpickDedupe || !hasSavedIndex()) return null;
    const pageId = S.pageId && S.pageId();
    if (!pageId) return null;
    const media = mainMedia(document.body, { skipGrid: true });
    const src = media
      ? (media.tagName === 'VIDEO' ? media.getAttribute('poster') || media.currentSrc || media.src : media.currentSrc || media.src) || ''
      : '';
    return PinpickDedupe.find(
      savedIndex,
      {
        id: pageId,
        site: S.id,
        pinId: S.id === 'pinterest' && /^\d+$/.test(String(pageId)) ? String(pageId) : null,
        src,
        link: location.href,
      },
      { ytFormat: destPrefs.ytFormat, wholePost: true }
    );
  }

  function syncSavedBadge(tile, knownRec) {
    if (!tile || !tile.isConnected) return;
    const rec = destPrefs.skipDuplicates
      ? (knownRec !== undefined ? knownRec : savedRecordForTile(tile))
      : null;
    if (rec) {
      let badge = tile.querySelector('.pinpick-saved');
      if (!badge) {
        const mark = tile.querySelector('.pinpick-mark');
        const box = mark ? mark.parentElement : null;
        if (box) {
          badge = document.createElement('div');
          badge.className = 'pinpick-saved';
          badge.setAttribute('aria-hidden', 'true');
          badge.innerHTML = `${SAVED_CHECK_SVG}<span>Saved</span>`;
          mark.after(badge);
        }
      }
      if (badge) badge.classList.toggle('pinpick-missing', !!rec.missing);
      tile.setAttribute(SAVED_ATTR, rec.missing ? 'missing' : '');
      tile.dataset.pinpickSavedWhere = whereOf(rec);
    } else {
      const badge = tile.querySelector('.pinpick-saved');
      if (badge) badge.classList.remove('pinpick-missing');
      tile.removeAttribute(SAVED_ATTR);
      delete tile.dataset.pinpickSavedWhere;
    }
  }

  function pulseSavedBadge(tile) {
    const badge = tile && tile.querySelector('.pinpick-saved');
    if (!badge) return;
    badge.classList.remove('pinpick-dup-pulse');
    void badge.offsetWidth;
    badge.classList.add('pinpick-dup-pulse');
  }

  function refreshSavedBadges() {
    document.querySelectorAll(`[${ID_ATTR}]`).forEach((tile) => syncSavedBadge(tile));
    if (tpopOpen()) {
      tShown = '';
      paintTPop();
    }
  }

  function decorate(tile) {
    const id = S.tileId(tile);
    if (!id) return;
    if (tile.getAttribute(ID_ATTR) !== id) tile.setAttribute(ID_ATTR, id);

    if (!tile.querySelector('.pinpick-mark')) {
      const media = mainMedia(tile);
      if (media) {
        const box = S.boxFor ? S.boxFor(media, tile) : mediaBox(media, tile);
        if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
        const veil = document.createElement('div');
        veil.className = 'pinpick-veil';
        const mark = document.createElement('div');
        mark.className = 'pinpick-mark';
        mark.innerHTML = CHECK_SVG;
        const open = document.createElement('div');
        open.className = 'pinpick-open';
        open.title = `Open this ${S.item} (picks are kept)`;
        open.innerHTML = `${OPEN_SVG}<span>Open</span>`;
        box.append(veil, mark, open);
      }
    }

    if (S.soundOf) labelSound(tile);
    syncSavedBadge(tile);

    if (state.tray.has(id)) tile.setAttribute(SEL_ATTR, '');
    else tile.removeAttribute(SEL_ATTR);
  }

  // The sound a reel uses, on the reel, so you can pick by it. Orange when it's trending.
  function labelSound(tile) {
    const sound = S.soundOf(tile);
    const text = sound ? `${sound.trending ? 'Trending · ' : ''}${sound.title}` : '';
    let label = tile.querySelector('.pinpick-sound');
    if (!text) return label && label.remove();
    if (!label) {
      label = document.createElement('div');
      label.innerHTML = `${NOTE_SVG}<span></span>`;
      tile.querySelector('.pinpick-mark')?.before(label);
    }
    const cls = `pinpick-sound${sound.trending ? ' hot' : ''}`;
    if (label.className !== cls) label.className = cls;
    const span = label.querySelector('span');
    if (span.textContent !== text) span.textContent = text;
  }

  function findTiles() {
    const tiles = new Set();
    document.querySelectorAll(S.mediaSelector).forEach((el) => {
      if (host.contains(el)) return;
      const tile = S.tileFor(el);
      if (tile) tiles.add(tile);
    });
    return tiles;
  }

  function undecorate(tile) {
    tile.removeAttribute(ID_ATTR);
    tile.removeAttribute(SEL_ATTR);
    tile.removeAttribute(SAVED_ATTR);
    delete tile.dataset.pinpickSavedWhere;
    tile.querySelectorAll('.pinpick-veil, .pinpick-mark, .pinpick-open, .pinpick-sound, .pinpick-saved').forEach((el) => el.remove());
  }

  function scan() {
    const live = findTiles();
    // Clean up recycled/virtualized tiles (e.g. Instagram grids) whose media was unmounted.
    document.querySelectorAll(`[${ID_ATTR}]`).forEach((tile) => {
      if (!live.has(tile)) undecorate(tile);
    });
    live.forEach(decorate);
  }

  let scanTimer = null;
  const isOwnNode = (n) =>
    n && n.nodeType === 1 && (n === host || host.contains(n) || (n.classList && [...n.classList].some((c) => c.startsWith('pinpick-'))));
  function scheduleScan(records) {
    if (!state.active || scanTimer) return;
    // Ignore mutations caused by Pinpick's own badges, previews or toolbar.
    if (
      Array.isArray(records) &&
      records.every((r) => isOwnNode(r.target) || ([...r.addedNodes, ...r.removedNodes].length > 0 && [...r.addedNodes, ...r.removedNodes].every(isOwnNode)))
    ) {
      return;
    }
    scanTimer = setTimeout(() => {
      scanTimer = null;
      if (state.active) scan();
    }, 200);
  }

  // Sites keep adding, recycling and swapping media (image -> video) as you scroll.
  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const onScrollScan = () => scheduleScan();
  window.addEventListener('scroll', onScrollScan, { passive: true });

  // ---------------------------------------------------------------------------
  // The tray (persisted, shared by all tabs and sites)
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

  // What a save left on a pick: why it failed, and which slides are already done.
  const stateOf = (it) => `${it._err || ''}|${(it.savedSlides || []).join()}`;

  let traySeen = false;
  try {
    chrome.storage.local.get(STORE_KEY).then((res) => {
      if (!traySeen) loadTray(res[STORE_KEY]);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[STORE_KEY]) return;
      traySeen = true;
      const next = changes[STORE_KEY].newValue || [];
      const same =
        next.length === state.tray.size &&
        next.every((it) => state.tray.has(it.id) && stateOf(state.tray.get(it.id)) === stateOf(it));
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

  function setSelected(tile, on, { quiet = false, forceDuplicate = false } = {}) {
    const id = tile.getAttribute(ID_ATTR);
    if (!id) return;
    if (on) {
      if (!state.tray.has(id)) {
        const item = buildItem(id, tile, mainMedia(tile));
        if (forceDuplicate) item.forceDuplicate = true;
        state.tray.set(id, item);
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
    let tiles = [...document.querySelectorAll(`[${ID_ATTR}]`)];
    tiles = tiles.filter((t) => !(S.skipInAll && S.skipInAll(t)));
    let skippedCount = 0;
    if (destPrefs.skipDuplicates) {
      const eligible = [];
      for (const t of tiles) {
        const id = t.getAttribute(ID_ATTR);
        if (!state.tray.has(id) && savedRecordForTile(t)) skippedCount++;
        else eligible.push(t);
      }
      tiles = eligible;
    }
    const allSelected = tiles.length > 0 && tiles.every((t) => state.tray.has(t.getAttribute(ID_ATTR)));
    if (!allSelected && tiles.length === 0 && skippedCount > 0) {
      flash(`All <b>${skippedCount}</b> loaded are already saved`, 'warn', 4000);
      return;
    }
    tiles.forEach((t) => setSelected(t, !allSelected, { quiet: true }));
    persist();
    render();
    if (!allSelected && skippedCount > 0) {
      flash(`Selected <b>${tiles.length}</b> · skipped ${skippedCount} already saved`, 'ok', 3500);
    }
  }

  function clearTray() {
    state.tray.clear();
    document.querySelectorAll(`[${SEL_ATTR}]`).forEach((t) => t.removeAttribute(SEL_ATTR));
    persist();
    render();
  }

  // On a pin's own page (/pin/123/): add the big pin itself.
  function toggleCloseupPin() {
    const pinId = S.pageId();
    if (!pinId) return;
    let missingRec = null;
    if (state.tray.has(pinId)) {
      state.tray.delete(pinId);
    } else {
      const media = mainMedia(document.body, { skipGrid: true });
      if (!media) {
        flash(`Couldn’t find this ${S.item}’s image`, 'warn');
        return;
      }
      const scope = S.pageScope(media);
      const candidate = buildItem(pinId, scope, media, pinId);
      if (destPrefs.skipDuplicates) {
        const rec = savedRecordForItem(candidate) || savedRecordForPage();
        if (rec) {
          if (rec.missing) {
            clearPendingDup();
            candidate.forceDuplicate = true;
            missingRec = rec;
          } else {
            showDuplicateNotice(rec, { item: candidate });
            return;
          }
        }
      }
      state.tray.set(pinId, candidate);
    }
    document.querySelectorAll(`[${ID_ATTR}="${CSS.escape(pinId)}"]`).forEach((t) => decorate(t));
    persist();
    render();
    if (missingRec) {
      flash('Saved before, but the file has moved or been deleted', 'warn', 5000);
      countEl.title = `Previously in ${whereOf(missingRec)}`;
    }
  }

  function setActive(on) {
    if (state.busy && !on) return;
    state.active = on;
    document.documentElement.classList.toggle('pinpick-on', on);
    if (on) {
      scan();
      try {
        chrome.runtime.sendMessage({ type: 'pinpick:check-files' }).catch(() => {});
      } catch (_) {}
    } else {
      drag = null;
      stopPreview();
      if (pendingDup && pendingDup.tile) clearPendingDup();
    }
    if (S.onToggle) S.onToggle(on);
    render();
  }

  // ---------------------------------------------------------------------------
  // Hover preview: in select mode the overlay keeps the site from seeing the mouse,
  // so Pinpick plays the hovered video itself (muted, looping, same file it would download).
  // ---------------------------------------------------------------------------
  const previewCache = new Map(); // tile id -> URL known to play | null (nothing playable)
  let preview = null; // { tile, video, timer, askedWorker }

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

  function siteIsPlaying(tile) {
    return [...tile.querySelectorAll(VIDEO_SELECTOR)].some((v) => !v.paused && v.readyState > 2);
  }

  function startPreview(tile) {
    if (preview && preview.tile === tile) return;
    stopPreview();
    if (!S.isVideo(tile) || S.noPreview) return;
    const token = { tile, video: null, timer: null, askedWorker: false };
    preview = token;
    // A tiny pause so sweeping the mouse across the grid doesn't start a download per tile.
    token.timer = setTimeout(() => runPreview(token), 40);
  }

  function runPreview(token) {
    const { tile } = token;
    if (preview !== token || !tile.isConnected || siteIsPlaying(tile)) return;
    const id = tile.getAttribute(ID_ATTR);
    const cached = previewCache.get(id);
    if (cached === null) return; // known to have nothing playable
    let urls = cached ? [cached] : S.previewUrls(tile);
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
        const item = state.tray.get(id) || buildItem(id, tile, media);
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

  // Sites like YouTube trigger inline hover previews when mouse/pointer hover events reach a card
  // or its outer wrapper. Stopping propagation in capture phase keeps CSS :hover working for our
  // Open chip while keeping the site from spawning a preview player over the tile.
  function isBlockedHoverTarget(node) {
    if (!node || !node.closest) return false;
    if (tileFrom(node)) return true;
    return !!(S.hoverSelector && node.matches && node.matches(S.hoverSelector) && node.querySelector(`[${ID_ATTR}]`));
  }

  window.addEventListener(
    'pointerover',
    (e) => {
      if (!state.active || fromToolbar(e)) return;
      if (S.noPreview && isBlockedHoverTarget(e.target)) {
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
      if (drag) return;
      const tile = tileFrom(e.target);
      if (tile) startPreview(tile);
      else stopPreview();
    },
    true
  );
  ['pointerenter', 'mouseover', 'mouseenter', 'mousemove'].forEach((type) => {
    window.addEventListener(
      type,
      (e) => {
        if (!state.active || !S.noPreview || passThrough || fromToolbar(e)) return;
        if (!isBlockedHoverTarget(e.target)) return;
        e.stopPropagation();
        e.stopImmediatePropagation();
      },
      true
    );
  });
  window.addEventListener(
    'play',
    (e) => {
      if (!state.active || !S.isSitePreview || !S.isSitePreview(e.target)) return;
      try {
        e.target.pause();
      } catch (_) {}
    },
    true
  );
  document.addEventListener('pointerleave', stopPreview);

  // Go one level deeper into a pin without losing picks or leaving select mode.
  function openTile(tile) {
    const target = S.openTarget(tile);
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
      if (!fromToolbar(e)) closeAllPops();
      if (!state.active || passThrough || e.button !== 0 || fromToolbar(e)) return;
      const tile = tileFrom(e.target);
      if (!tile) return;
      swallow(e);
      if (isOpenChip(e) || e.metaKey || e.ctrlKey) return; // handled on click
      const id = tile.getAttribute(ID_ATTR);
      const value = !state.tray.has(id);
      if (value && destPrefs.skipDuplicates) {
        const rec = savedRecordForTile(tile);
        if (rec) {
          syncSavedBadge(tile, rec);
          if (rec.missing) {
            clearPendingDup();
            drag = { value: true, last: tile };
            lastPointer = { x: e.clientX, y: e.clientY };
            setSelected(tile, true, { forceDuplicate: true });
            flash('Saved before, but the file has moved or been deleted', 'warn', 5000);
            countEl.title = `Previously in ${whereOf(rec)}`;
            requestAnimationFrame(autoScroll);
            return;
          }
          pulseSavedBadge(tile);
          showDuplicateNotice(rec, { tile });
          return;
        }
      }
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
      if (drag.value && destPrefs.skipDuplicates && !state.tray.has(tile.getAttribute(ID_ATTR)) && savedRecordForTile(tile)) {
        return;
      }
      setSelected(tile, drag.value);
    }
  }

  window.addEventListener(
    'pointermove',
    (e) => {
      if (drag) {
        lastPointer = { x: e.clientX, y: e.clientY };
        paintAt(e.clientX, e.clientY);
      }
      if (state.active && S.noPreview && !passThrough && !fromToolbar(e) && isBlockedHoverTarget(e.target)) {
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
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

  // Swallow the site's own handling on tiles while selecting (no opening pins, no Save menus).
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
      // Close any open popover first (before exiting select mode) and return focus to its trigger.
      if (e.key === 'Escape') {
        if (tpopOpen()) {
          swallow(e);
          closeTPop();
          countEl.focus({ preventScroll: true });
          return;
        }
        if (fpopOpen()) {
          swallow(e);
          closeFPop();
          btn.fmt.focus({ preventScroll: true });
          return;
        }
        if (cpopOpen()) {
          swallow(e);
          closeCPop();
          btn.dest.focus({ preventScroll: true });
          return;
        }
        if (popOpen()) {
          swallow(e);
          closePop();
          btn.board.focus({ preventScroll: true });
          return;
        }
      }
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
  // Floating toolbar (shadow DOM so the site's CSS can't touch it)
  // ---------------------------------------------------------------------------
  const host = document.createElement('div');
  host.id = 'pinpick-root';
  host.dataset.version = VERSION;
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483646; left: 0; bottom: 0; width: 0; height: 0;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { all: initial; --ease-out: cubic-bezier(0.23, 1, 0.32, 1); }
      * { box-sizing: border-box; }
      .wrap { position: fixed; left: 50%; bottom: max(22px, env(safe-area-inset-bottom)); transform: translate3d(-50%, 0, 0);
        max-width: calc(100vw - 24px);
        isolation: isolate; backface-visibility: hidden; contain: layout style;
        font: 500 13px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
        color: #f5f5f7; -webkit-font-smoothing: antialiased; letter-spacing: -0.01em; }
      .bar { position: relative; overflow: hidden; display: flex; align-items: center; gap: 4px; padding: 5px; border-radius: 999px;
        max-width: 100%;
        isolation: isolate; transform: translateZ(0); backface-visibility: hidden;
        background: rgba(24, 24, 27, .78);
        -webkit-backdrop-filter: blur(28px) saturate(1.7); backdrop-filter: blur(28px) saturate(1.7);
        border: 1px solid rgba(255,255,255,.10);
        box-shadow: 0 14px 44px rgba(0,0,0,.34), 0 2px 8px rgba(0,0,0,.2), inset 0 1px 0 rgba(255,255,255,.07); }
      .bar > :not(.fill) { position: relative; z-index: 2; transform: translateZ(0); }

      /* Progress: a soft fill that sweeps across the whole pill */
      .fill { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; z-index: 0; pointer-events: none; opacity: 0;
        transform: scaleX(0); transform-origin: left; will-change: transform;
        background: linear-gradient(90deg, rgba(10,132,255,.10), rgba(10,132,255,.32));
        transition: transform .35s var(--ease-out), opacity .25s ease, background .35s ease; }
      .fill::after { content: ""; position: absolute; top: 0; bottom: 0; right: 0; width: 60px;
        background: linear-gradient(90deg, transparent, rgba(255,255,255,.16));
        animation: pp-shimmer 1.1s ease-in-out infinite; }
      .bar.busy .fill { opacity: 1; }
      .bar.finished .fill { opacity: 1; transform: scaleX(1) !important;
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
      button.count { display: inline-block; line-height: 34px; }
      .count:not(.can) { pointer-events: auto; cursor: default; background: none !important; transform: none !important; }
      .count .from { margin-left: 5px; color: #64D2FF; }
      .count .chev { width: 11px; height: 11px; margin-left: 5px; opacity: .55; vertical-align: -1px; }
      .count { padding: 0 12px; min-width: 104px; text-align: center; white-space: nowrap; color: rgba(255,255,255,.62);
        font-variant-numeric: tabular-nums; }
      .count b { color: #fff; font-weight: 600; margin-right: 1px; }
      .count.ok { color: #30D158; }
      .count.warn { color: #FF9F0A; }
      .stop { background: #3D1F20; color: #FF6961; font-weight: 600; box-shadow: inset 0 1px 0 rgba(255,255,255,.06); }
      .stop:hover { background: #4F2322; color: #fff; }
      .stop:disabled, .stop:disabled:hover { background: #2E1F20; color: rgba(255,105,97,.65); cursor: default; transform: none; }
      .retry { color: #FF9F0A; font-weight: 600; background: rgba(255,159,10,.14); }
      .retry:hover { background: rgba(255,159,10,.24); }
      .anyway { color: #FF9F0A; font-weight: 600; background: rgba(255,159,10,.14); }
      .anyway:hover { background: rgba(255,159,10,.24); color: #FFB340; }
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
      .fmt { padding: 0 10px 0 11px; gap: 6px; color: rgba(255,255,255,.6); max-width: 156px; }
      .fmt .fname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .fmt .chev { width: 12px; height: 12px; opacity: .6; }
      .fmt.on, .fmt[aria-expanded="true"] { color: #fff; background: #1B2B40; box-shadow: inset 0 1px 0 rgba(255,255,255,.06); }
      .fmt.on:hover, .fmt[aria-expanded="true"]:hover { background: #22364F; }
      .fmt.on .pin { color: #64D2FF; }
      .fmt:disabled { cursor: default; transform: none; color: rgba(255,255,255,.45); }
      .fmt:disabled:hover { background: transparent; }
      .fpop { width: 328px; max-height: min(540px, 80vh); transform-origin: 75% 100%; }
      .fpop .seg { margin-bottom: 2px; }
      .fsec .pop-label { padding-top: 12px; }
      .fquals { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; padding: 0 2px; }
      .fquals button { height: 32px; padding: 0 4px; justify-content: center; border-radius: 9px; font-size: 12px;
        background: rgba(255,255,255,.07); color: rgba(255,255,255,.72); }
      .fquals button:hover { color: #fff; background: rgba(255,255,255,.12); }
      .fquals button.sel { color: #fff; background: #0A84FF; box-shadow: 0 1px 3px rgba(0,0,0,.25); }
      .fquals button.sel:hover { background: #2B95FF; }
      .row.coll { box-sizing: border-box; display: flex; align-items: center; cursor: pointer; white-space: nowrap;
        transition: background-color .15s ease, color .15s ease; }
      .row.coll:hover { background: rgba(255,255,255,.09); }
      .row.coll:focus-visible { outline: 2px solid #0A84FF; outline-offset: -2px; }
      .row.coll .thumb { background: rgba(100,210,255,.14); color: #64D2FF; }
      .row.coll .rm-coll { width: 22px; height: 22px; padding: 0; border-radius: 999px; flex: none; justify-content: center;
        color: rgba(255,255,255,.48); opacity: 0; }
      .row.coll .rm-coll svg { width: 11px; height: 11px; }
      .row.coll:hover .rm-coll, .row.coll:focus-within .rm-coll, .row.coll .rm-coll:focus-visible { opacity: 1; }
      .row.coll .rm-coll:hover { color: #fff; background: rgba(255,255,255,.14); }
      @media (hover: none) { .row.coll .rm-coll { opacity: 1; } }
      .pop { position: absolute; right: 0; bottom: calc(100% + 10px); width: 304px; max-width: calc(100vw - 24px); max-height: min(420px, 70vh);
        display: flex; flex-direction: column; padding: 8px; border-radius: 18px;
        background: rgba(30,30,32,.94); -webkit-backdrop-filter: blur(28px) saturate(1.6); backdrop-filter: blur(28px) saturate(1.6);
        border: 1px solid rgba(255,255,255,.10);
        box-shadow: 0 18px 50px rgba(0,0,0,.42), 0 2px 8px rgba(0,0,0,.24), inset 0 1px 0 rgba(255,255,255,.06);
        transform-origin: 82% 100%; animation: pp-pop .16s var(--ease-out); }
      @keyframes pp-pop { from { opacity: 0; transform: translateY(4px) scale(.97); } }
      @keyframes pp-tpop { from { opacity: 0; transform: translateX(-50%) translateY(4px) scale(.97); } }
      .pop-head { padding: 6px 8px 8px; font-weight: 600; color: #fff; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .pop-head small { font-weight: 500; color: rgba(255,255,255,.45); }
      .pop-head-links { display: inline-flex; align-items: center; gap: 2px; margin: -5px -6px -5px 0; }
      .pop-head-links .link { margin: 0; }
      .pop-find { all: unset; box-sizing: border-box; height: 34px; padding: 0 12px; border-radius: 10px; margin: 0 0 6px;
        background: rgba(255,255,255,.08); color: #fff; font: inherit; }
      .pop-find::placeholder { color: rgba(255,255,255,.4); }
      .pop-find:focus { box-shadow: 0 0 0 2px rgba(10,132,255,.7); }
      .pop-list { overflow-y: auto; overscroll-behavior: contain; margin: 0 -2px; padding: 0 2px; }
      .pop-list::-webkit-scrollbar { width: 6px; }
      .pop-list::-webkit-scrollbar-thumb { background: rgba(255,255,255,.18); border-radius: 3px; }
      .pop-label { padding: 10px 8px 4px; font-size: 11px; font-weight: 600; letter-spacing: .02em; color: rgba(255,255,255,.42); text-transform: uppercase; }
      .pop-label-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .sync-link { height: 22px; margin: -4px -6px -4px 0; padding: 0 7px; font-size: 11px; font-weight: 500; letter-spacing: 0;
        text-transform: none; color: #64D2FF; }
      .sync-link:hover { color: #fff; background: rgba(100,210,255,.16); }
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
      .cpop { width: 328px; max-height: min(560px, 82vh); transform-origin: 65% 100%; }
      .cpop > :not(.clist) { flex: none; }
      .cpop .pop-label { padding-bottom: 6px; }
      .clist { max-height: 224px; }
      .cpath { margin: 0 0 4px; padding: 0 8px; font-size: 12px; line-height: 1.4; color: rgba(255,255,255,.45); white-space: normal; overflow-wrap: anywhere; }
      .cpath b { color: #64D2FF; font-weight: 600; }
      .seg { display: flex; gap: 2px; padding: 3px; border-radius: 11px; background: rgba(255,255,255,.07); }
      .seg button { flex: 1 1 auto; min-width: 0; height: 28px; padding: 0 9px; border-radius: 8px; justify-content: center;
        font-size: 12px; color: rgba(255,255,255,.7); }
      .seg button:hover { color: #fff; background: rgba(255,255,255,.06); }
      .seg button.sel { color: #fff; background: rgba(255,255,255,.17); box-shadow: 0 1px 3px rgba(0,0,0,.25); }
      .seg .t { overflow: hidden; text-overflow: ellipsis; }
      .places button { flex: 1 1 0; }
      /* "Your picks": what's in the tray, and where each one came from */
      .tpop { left: 50%; right: auto; width: min(348px, calc(100vw - 24px)); margin-left: 0; max-height: min(520px, 76vh);
        transform: translateX(-50%); transform-origin: 50% 100%; animation: pp-tpop .16s var(--ease-out); }
      .tpop > :not(.tlist) { flex: none; }
      .tsites { margin: 0 0 4px; }
      .tlist { overflow-y: auto; overscroll-behavior: contain; }
      .tlist::-webkit-scrollbar { width: 6px; }
      .tlist::-webkit-scrollbar-thumb { background: rgba(255,255,255,.18); border-radius: 3px; }
      .tgroup { padding: 8px; }
      .tgroup + .tgroup { border-top: 1px solid rgba(255,255,255,.08); }
      .thead { display: flex; align-items: center; gap: 2px; margin-bottom: 8px; }
      .thead .where { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.3; color: rgba(255,255,255,.55); }
      .thead .where b { color: #fff; font-weight: 600; }
      .thead button { height: 26px; padding: 0 9px; font-size: 12px; color: rgba(255,255,255,.7); }
      .thead button:hover { color: #fff; }
      .tgrid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
      .tpick { position: relative; aspect-ratio: 1; }
      .tpick a { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; border-radius: 9px; overflow: hidden;
        background: rgba(255,255,255,.08); color: rgba(255,255,255,.6); font-size: 11px; text-decoration: none; }
      .tpick a:focus-visible { outline: 2px solid #0A84FF; outline-offset: 1px; }
      .tpick.failed a::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 2px #FF9F0A; pointer-events: none; }
      .tpick .was-saved { position: absolute; left: 4px; top: 4px; padding: 1px 5px; border-radius: 999px;
        background: rgba(20,20,22,.82); color: #30D158; font-size: 9.5px; font-weight: 600; line-height: 1.3;
        border: 1px solid rgba(48,209,88,.35); pointer-events: none; }
      .tpick img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .tpick .vid { position: absolute; left: 5px; bottom: 5px; width: 13px; height: 13px; color: #fff; filter: drop-shadow(0 1px 2px rgba(0,0,0,.7)); pointer-events: none; }
      .tpick button { position: absolute; top: -4px; right: -4px; width: 20px; height: 20px; padding: 0; justify-content: center;
        background: #3A3A3C; color: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.5); opacity: 0; }
      .tpick button::after { content: ""; position: absolute; inset: -6px; }
      .tpick:hover button, .tpick:focus-within button, .tpick button:focus-visible { opacity: 1; }
      .tpick button svg { width: 10px; height: 10px; }
      @media (hover: none) { .tpick button { opacity: 1; } }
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
      @media (prefers-reduced-motion: reduce) {
        .fill, button, .row.coll, .ring .val, .tog i, .tog i::after, .hint { transition-duration: .01ms !important; }
        .fill::after, .ring.spin, .pop, .tpop { animation: none !important; }
        button:active { transform: none; }
      }
    </style>
    <div class="wrap">
      <div class="hint">Tap to pick · drag across to pick many · ⌘-click or “Open” to go deeper · Esc to exit</div>
      <div class="bar" role="toolbar" aria-label="Pinpick">
        <div class="fill"></div>
        <button data-act="start" title="Select ${S.items} (⌥⇧S)">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16.2 9.5"/></svg>
          <span>Select</span>
        </button>
        <button data-act="done">Done</button>
        <div class="sep" data-part="sep1"></div>
        <button class="count" data-act="picks" aria-live="polite" aria-haspopup="dialog" aria-expanded="false">Select ${S.items}</button>
        <div class="sep" data-part="sep2"></div>
        <button data-act="addpin" title="Add the pin on this page">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          <span>Add this pin</span>
        </button>
        <button data-act="savesound" hidden title="Save this whole sound as an audio file">${NOTE_SVG}<span>Save sound</span></button>
        <button data-act="all" title="Select everything loaded so far (⌘A)">Select all</button>
        <button data-act="clear" title="Empty your picks">Clear</button>
        <button data-act="folder" class="icon" title="Open your picks folder" aria-label="Open your picks folder">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
        </button>
        <button data-act="sounds" class="icon" hidden title="Sounds from your saved reels" aria-label="Sounds from your saved reels">${NOTE_SVG}</button>
        <button data-act="fullsong" hidden title="Find and save the full song as MP3 on YouTube">${NOTE_SVG}<span>Get full song</span></button>
        <button data-act="reveal" class="reveal" hidden title="Show the files in Finder">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          <span class="rlabel">Show in Finder</span>
        </button>
        <button data-act="anyway" class="anyway" hidden title="Pick or save this item anyway">
          <span class="alabel">Pick anyway</span>
        </button>
        <button data-act="retry" class="retry" hidden title="Retry failed downloads">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
          <span class="rtlabel">Retry</span>
        </button>
        <button data-act="dest" class="board dest" hidden title="Where these picks go" aria-haspopup="dialog" aria-expanded="false">
          <svg aria-hidden="true" class="pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          <span class="bname">Pins</span>
          <svg aria-hidden="true" class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 14l5-5 5 5"/></svg>
        </button>
        <button data-act="format" class="fmt" hidden title="Save YouTube videos as MP4 or MP3" aria-haspopup="dialog" aria-expanded="false">
          <svg aria-hidden="true" class="pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.2l5.2 2.8-5.2 2.8z"/></svg>
          <span class="fname">MP4 Max</span>
          <svg aria-hidden="true" class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 14l5-5 5 5"/></svg>
        </button>
        <button data-act="board" class="board" hidden title="Also save your picks to a Pinterest board" aria-haspopup="dialog" aria-expanded="false">
          <svg aria-hidden="true" class="pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>
          <span class="bname">Board</span>
          <span class="new" hidden>new</span>
          <svg aria-hidden="true" class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 14l5-5 5 5"/></svg>
        </button>
        <button data-act="download" class="primary" disabled>
          <svg aria-hidden="true" class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="M7 10.5l5 5 5-5"/><path d="M5 19.5h14"/></svg>
          <svg aria-hidden="true" class="ring" viewBox="0 0 20 20"><circle class="trk" cx="10" cy="10" r="8"/><circle class="val" cx="10" cy="10" r="8"/></svg>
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
      <div class="pop tpop" hidden role="dialog" aria-label="Your picks">
        <div class="pop-head">Your picks
          <button class="link" data-act="clear" title="Take every pick off the list">Clear all</button>
        </div>
        <div class="seg tsites" role="group" aria-label="Show picks from"></div>
        <div class="tlist"></div>
        <div class="cnote">Picks are kept in one list for all your tabs, until you download or clear them.</div>
      </div>
      <div class="pop cpop" hidden role="dialog" aria-label="Where picks go">
        <div class="pop-head">Save picks into
          <span class="pop-head-links">
            <button class="link" data-act="history" title="See your recently saved picks">Recent</button>
            <button class="link" data-act="settings" title="Open all of Pinpick's settings">All settings</button>
          </span>
        </div>
        <div class="cpath"></div>
        <div class="pop-label">Sort by</div>
        <div class="seg layouts" role="group" aria-label="Sort by"></div>
        <div class="pop-label pop-label-row">
          <span>Or collect into</span>
          <button class="sync-link" data-act="reconnect" hidden title="Allow reading your linked folder again to list its Finder subfolders">Sync Finder folders</button>
        </div>
        <input class="pop-find cfind" type="text" placeholder="New or find a collection" spellcheck="false" autocomplete="off">
        <div class="pop-list clist" role="listbox"></div>
        <div class="pop-label">Location</div>
        <div class="seg places" role="group" aria-label="Location"></div>
        <div class="cnote"></div>
      </div>
      <div class="pop fpop" hidden role="dialog" aria-label="Save YouTube videos as">
        <div class="pop-head">Save YouTube as <small class="fpop-n"></small></div>
        <div class="seg fmts" role="group" aria-label="Format"></div>
        <div class="fsec" data-sec="video">
          <div class="pop-label">MP4 quality</div>
          <div class="fquals vquals" role="group" aria-label="MP4 quality"></div>
          <div class="togs">
            <button class="tog ytcompat" role="switch" aria-checked="true" title="Prefer H.264 so videos play in Finder Quick Look and QuickTime on every Mac"><span>QuickTime-friendly (H.264)</span><i></i></button>
          </div>
          <div class="cnote fnote"></div>
        </div>
        <div class="fsec" data-sec="audio" hidden>
          <div class="pop-label">MP3 quality</div>
          <div class="fquals aquals" role="group" aria-label="MP3 quality"></div>
          <div class="cnote">Converted from the best sound YouTube offers, right here in your browser.</div>
        </div>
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
    anyway: $('[data-act="anyway"]'),
    retry: $('[data-act="retry"]'),
    folder: $('[data-act="folder"]'),
    sounds: $('[data-act="sounds"]'),
    fullsong: $('[data-act="fullsong"]'),
    savesound: $('[data-act="savesound"]'),
    download: $('[data-act="download"]'),
    board: $('[data-act="board"]'),
    dest: $('[data-act="dest"]'),
    fmt: $('[data-act="format"]'),
  };
  const sep1 = $('[data-part="sep1"]');
  const sep2 = $('[data-part="sep2"]');
  const dlLabel = btn.download.querySelector('span');
  const ring = btn.download.querySelector('.ring');
  const ringVal = btn.download.querySelector('.ring .val');
  const addLabel = btn.addpin.querySelector('span');
  let revealTimer = null;
  let revealFromDup = false;
  let anywayTimer = null;
  let pendingDup = null; // { tile, item, items, rec }
  let fullSongTimer = null;
  let lastSavedId = null;
  let lastRevealExpect = null;
  let lastFullSong = null;

  function clearPendingDup() {
    clearTimeout(anywayTimer);
    anywayTimer = null;
    pendingDup = null;
    btn.anyway.hidden = true;
    if (revealFromDup) {
      revealFromDup = false;
      lastRevealExpect = null;
      clearTimeout(revealTimer);
      revealTimer = null;
      btn.reveal.hidden = true;
      btn.folder.hidden = false;
    }
  }

  function showDuplicateNotice(rec, { tile = null, item = null, items = null, count = 1, records = null } = {}) {
    clearPendingDup();
    const where = whereOf(rec);
    const shortWhere = shortName(where, 34);
    const isMissing = !!(rec && rec.missing);
    const allMissing =
      count > 1
        ? (Array.isArray(records) && records.length ? records.every((r) => r && r.missing) : isMissing)
        : isMissing;
    if (allMissing) {
      flash('Saved before, but the file has moved or been deleted', 'warn', 8000);
      const locs = count > 1 && Array.isArray(records) && records.length
        ? [...new Set(records.map((r) => whereOf(r)).filter(Boolean))]
        : where ? [where] : [];
      countEl.title = count > 1 && locs.length > 1
        ? `Previously saved:\n${locs.slice(0, 6).join('\n')}${locs.length > 6 ? `\n+${locs.length - 6} more` : ''}`
        : `Previously in ${where}`;
    } else if (count > 1) {
      flash(`All <b>${count}</b> already saved`, 'warn', 8000);
      const locs = Array.isArray(records) && records.length
        ? [...new Set(records.map((r) => whereOf(r)).filter(Boolean))]
        : where ? [where] : [];
      countEl.title = locs.length
        ? `Already saved:\n${locs.slice(0, 6).join('\n')}${locs.length > 6 ? `\n+${locs.length - 6} more` : ''}`
        : 'Already saved before';
    } else {
      flash(`Already in <b>${escHtml(shortWhere)}</b>`, 'warn', 8000);
      countEl.title = `Already saved: ${where}`;
    }
    const revealRec = !isMissing && rec && rec.downloadId != null
      ? rec
      : (count > 1 && Array.isArray(records) ? records.find((r) => r && !r.missing && r.downloadId != null) : null);
    if (revealRec) {
      lastSavedId = revealRec.downloadId;
      showReveal(8000, 'reveal');
      revealFromDup = true;
      lastRevealExpect = {
        file: revealRec.file || '',
        folder: revealRec.folder || '',
        where: whereOf(revealRec),
      };
    }
    const fromDownload = Array.isArray(items) && items.length > 0;
    if (fromDownload || tile || item) {
      pendingDup = { tile, item, items: fromDownload ? items : null, rec };
      btn.anyway.querySelector('.alabel').textContent = fromDownload ? 'Save anyway' : 'Pick anyway';
      btn.anyway.title = fromDownload
        ? count > 1 ? `Download these ${count} again anyway` : 'Download this again anyway'
        : 'Add this to your picks anyway';
      btn.anyway.hidden = false;
      anywayTimer = setTimeout(clearPendingDup, 8000);
    }
  }

  function runAct(act, how = 'click') {
    if (act === 'start') {
      setActive(true);
      hintEl.classList.add('show');
      setTimeout(() => hintEl.classList.remove('show'), 3600);
    } else if (act === 'done') {
      if (state.busy) {
        if (state.stopping) return;
        state.stopping = true;
        render();
        chrome.runtime.sendMessage({ type: 'pinpick:cancel' }).catch(() => {});
      } else {
        setActive(false);
      }
    } else if (act === 'all') selectAllLoaded();
    else if (act === 'clear') clearTray();
    else if (act === 'anyway') {
      const dup = pendingDup;
      clearPendingDup();
      clearTimeout(flashTimer);
      flashTimer = null;
      countEl.title = '';
      if (!dup) {
        render();
        return;
      }
      if (dup.items && dup.items.length) {
        const forced = dup.items.map(({ savedSlides, ...it }) => ({ ...it, forceDuplicate: true }));
        forced.forEach((it) => state.tray.set(it.id, it)); // back in the picks, so a failed one can be retried
        persist();
        download(forced, { forceDuplicate: true });
      } else if (dup.tile && dup.tile.isConnected) {
        const id = dup.tile.getAttribute(ID_ATTR);
        if (id) {
          const built = buildItem(id, dup.tile, mainMedia(dup.tile));
          built.forceDuplicate = true;
          state.tray.set(id, built);
          dup.tile.setAttribute(SEL_ATTR, '');
          persist();
          render();
        }
      } else if (dup.item && dup.item.id) {
        const forcedItem = { ...dup.item, forceDuplicate: true };
        state.tray.set(forcedItem.id, forcedItem);
        document.querySelectorAll(`[${ID_ATTR}="${CSS.escape(forcedItem.id)}"]`).forEach((t) => decorate(t));
        persist();
        render();
      } else {
        render();
      }
    }
    else if (act === 'retry') {
      const failed = [...state.tray.values()].filter((it) => it._err);
      if (failed.length) download(failed);
    } else if (act === 'addpin') toggleCloseupPin();
    else if (act === 'reveal' || act === 'folder') {
      const fromDup = act === 'reveal' && revealFromDup;
      const expect = fromDup ? lastRevealExpect : null;
      const msg = fromDup
        ? { type: 'pinpick:reveal', downloadId: lastSavedId, from: 'duplicate', expect, how, pageFocused: document.hasFocus() }
        : { type: 'pinpick:reveal', downloadId: act === 'reveal' ? lastSavedId : null, from: act, how, pageFocused: document.hasFocus() };
      chrome.runtime
        .sendMessage(msg)
        .then((r) => {
          if (!r || state.busy) return;
          if (r.via === 'not found') {
            const where = (expect && expect.where) || whereOf(expect);
            if (fromDup && revealFromDup) {
              revealFromDup = false;
              lastRevealExpect = null;
              clearTimeout(revealTimer);
              revealTimer = null;
              btn.reveal.hidden = true;
              btn.folder.hidden = false;
            }
            flash(`Saved in <b>${escHtml(shortName(where, 38))}</b>`, '', 5000);
            countEl.title = where;
            return;
          }
          if (r.via !== 'chosen folder') return;
          // A folder picked in settings: the browser can't open it in Finder, so say where it is.
          if (r.permission === 'granted') flash(`Your picks are in <b>${escHtml(r.name)}</b>`, '', 3600);
          else flash(`<b>${escHtml(r.name)}</b> needs your OK again`, 'warn', 3600);
          if (!cpopOpen() && !btn.dest.hidden) openCPop(); // its Location row says why, and switches to Downloads
        })
        .catch(() => {});
    }
    else if (act === 'choosefolder' || act === 'reconnect') {
      closeCPop();
      chrome.runtime.sendMessage({ type: 'pinpick:settings', section: act === 'reconnect' ? 'reconnect' : 'folder' }).catch(() => {});
    }
    else if (act === 'settings') {
      closeCPop();
      chrome.runtime.sendMessage({ type: 'pinpick:settings' }).catch(() => {});
    }
    else if (act === 'history') {
      closeCPop();
      chrome.runtime.sendMessage({ type: 'pinpick:open-history' }).catch(() => {});
    }
    else if (act === 'sounds') chrome.runtime.sendMessage({ type: 'pinpick:sounds' }).catch(() => {});
    else if (act === 'fullsong') {
      if (lastFullSong && lastFullSong.id) {
        chrome.runtime.sendMessage({ type: 'pinpick:sounds', soundId: lastFullSong.id }).catch(() => {});
      } else chrome.runtime.sendMessage({ type: 'pinpick:sounds' }).catch(() => {});
      btn.fullsong.hidden = true;
    }
    else if (act === 'savesound') saveSound();
    else if (act === 'download') download();
    else if (act === 'picks') (tpopOpen() ? closeTPop() : openTPop());
    else if (act === 'board') (popOpen() ? closePop() : openPop());
    else if (act === 'dest') (cpopOpen() ? closeCPop() : openCPop());
    else if (act === 'format') (fpopOpen() ? closeFPop() : openFPop());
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

  // Keep the toolbar attached if the site re-renders <body>; track page changes (these are single-page apps).
  let lastHref = '';
  const ticker = setInterval(() => {
    if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
    if (location.href !== lastHref) {
      lastHref = location.href;
      currentTopic(); // remember the search/board this tab is in
      render();
      if (state.active) scheduleScan();
    } else if (S.pageSound && btn.savesound.hidden && !state.busy && S.pageSound()) render(); // the sound's page has loaded
  }, 500);

  // Retire this copy if a newer version of Pinpick takes over the tab.
  document.addEventListener('pinpick:shutdown', () => {
    state.active = false;
    document.documentElement.classList.remove('pinpick-on');
    drag = null;
    stopPreview();
    observer.disconnect();
    window.removeEventListener('scroll', onScrollScan);
    clearInterval(ticker);
    host.remove();
  });

  function setStatus(html, cls = '') {
    countEl.className = 'count' + (cls ? ' ' + cls : '');
    countEl.innerHTML = html;
  }
  // "3 picked", and which site they're from when it isn't this one.
  const CHEV = '<svg aria-hidden="true" class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 14l5-5 5 5"/></svg>';
  function paintCount(n, on) {
    if (!n) {
      setStatus(`Select ${S.items}`);
      countEl.title = '';
      return;
    }
    const sites = [...new Set([...state.tray.values()].map(siteOf))];
    const from = sites.length > 1 ? `${sites.length} sites` : sites[0] !== S.id ? SITE_NAMES[sites[0]] || sites[0] : '';
    setStatus(`<b>${n}</b> ${on ? 'selected' : 'picked'}${from ? `<span class="from">${from}</span>` : ''}${CHEV}`, 'can');
    countEl.title = "See your picks and where they're from";
  }

  function render() {
    const n = state.tray.size;
    const on = state.active;
    const pinPage = !!S.pageId();
    const showTray = on || n > 0 || state.busy;
    const showFlash = !!flashTimer;

    btn.start.hidden = on || state.busy;
    btn.done.hidden = !on && !state.busy;
    btn.done.classList.toggle('stop', state.busy);
    btn.done.textContent = state.busy ? (state.stopping ? 'Stopping…' : 'Stop') : 'Done';
    btn.done.title = state.busy ? 'Stop downloading' : '';
    btn.done.disabled = state.busy && state.stopping;
    sep1.hidden = !showTray && !showFlash;
    countEl.hidden = !showTray && !showFlash;
    sep2.hidden = !showTray;
    btn.all.hidden = !on || state.busy;
    btn.clear.hidden = !on || n === 0 || state.busy;
    const failedCount = [...state.tray.values()].filter((it) => it._err).length;
    btn.retry.hidden = state.busy || failedCount === 0;
    if (!btn.retry.hidden) {
      btn.retry.querySelector('.rtlabel').textContent = `Retry ${failedCount}`;
      btn.retry.title = `Retry ${failedCount} failed ${failedCount > 1 ? 'downloads' : 'download'}`;
    }
    btn.download.hidden = !showTray;
    btn.addpin.hidden = !pinPage || state.busy;
    btn.dest.hidden = !showTray;
    btn.sounds.hidden = !S.soundOf || !showTray;
    const whole = !state.busy && S.pageSound && S.pageSound();
    btn.savesound.hidden = !whole;
    if (whole) btn.savesound.querySelector('span').textContent = `Save sound${whole.seconds ? ` · ${Math.floor(whole.seconds / 60)}:${String(whole.seconds % 60).padStart(2, '0')}` : ''}`;
    btn.dest.disabled = state.busy;
    if (showTray) paintDest();
    else closeCPop();
    const ytCount = ytCountNow();
    const showFmt = showTray && (ytCount > 0 || (S.id === 'youtube' && on));
    btn.fmt.hidden = !showFmt;
    btn.fmt.disabled = state.busy;
    if (showFmt && !state.busy) {
      paintFmt(ytCount);
      if (fpopOpen()) paintFPop();
    } else closeFPop();
    if (tpopOpen()) (n && !state.busy ? paintTPop() : closeTPop());
    const chip = showTray && canBoards();
    btn.board.hidden = !chip;
    btn.board.disabled = state.busy;
    if (chip) {
      paintChip();
      if (boardsState.status === 'idle') loadBoards();
    } else closePop();
    if (pinPage) {
      const added = state.tray.has(S.pageId());
      addLabel.textContent = added ? 'Added' : `Add this ${S.item}`;
      btn.addpin.classList.toggle('added', added);
    }

    bar.classList.toggle('busy', state.busy);
    btn.download.classList.toggle('saving', state.busy);
    btn.download.disabled = n === 0 || state.busy;
    if (!state.busy) dlLabel.textContent = n > 1 ? `Download ${n}` : 'Download';
    if (!state.busy && !flashTimer) {
      paintCount(n, on);
    }
  }

  // Progress covers both jobs: files to your Mac, then (if a board is chosen) saves on Pinterest.
  const prog = { done: 0, total: 0, part: 0, got: 0, size: 0, pinDone: 0, pinTotal: 0 };
  function setProgress(done, total, { part = 0, got = 0, size = 0 } = {}) {
    Object.assign(prog, { done, total, part, got, size });
    paintProgress();
  }
  function paintProgress() {
    const all = prog.total + prog.pinTotal;
    const p = all ? Math.min(1, (prog.done + prog.part + prog.pinDone) / all) : 0;
    fill.style.transform = `scaleX(${Math.max(0.04, p)})`;
    ring.classList.toggle('spin', p === 0);
    ringVal.style.strokeDashoffset = String(50.27 * (1 - p));
    dlLabel.textContent = `${Math.round(p * 100)}%`;
    // Big files say how far along they are.
    const mb = (n) => Math.round(n / 1e6);
    const size = prog.size > 8e6 ? ` · ${mb(prog.got)}${prog.size > prog.got ? ` of ${mb(prog.size)}` : ''} MB` : '';
    if (prog.done < prog.total) setStatus(`Saving <b>${Math.min(prog.done + 1, prog.total)}</b> of ${prog.total}${size}`);
    else if (prog.pinDone < prog.pinTotal) setStatus(`To Pinterest <b>${prog.pinDone + 1}</b> of ${prog.pinTotal}`);
    else setStatus(`Finishing…`);
  }

  function flash(html, cls, ms = 3200) {
    clearTimeout(flashTimer);
    setStatus(html, cls);
    countEl.hidden = false;
    sep1.hidden = false;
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
    revealFromDup = false;
    lastRevealExpect = null;
    btn.reveal.dataset.act = act;
    btn.reveal.querySelector('.rlabel').textContent = ACTIONS[act][0];
    btn.reveal.title = ACTIONS[act][1];
    btn.reveal.hidden = false;
    btn.folder.hidden = true; // Show in Finder does the same job while it's up
    revealTimer = setTimeout(() => {
      revealFromDup = false;
      lastRevealExpect = null;
      btn.reveal.hidden = true;
      btn.folder.hidden = false;
    }, ms);
  }

  function showFullSong(song, ms = 10000) {
    clearTimeout(fullSongTimer);
    lastFullSong = song;
    btn.fullsong.title = `Find “${[song.title, song.artist].filter(Boolean).join(' – ')}” on YouTube and save as MP3`;
    btn.fullsong.hidden = false;
    fullSongTimer = setTimeout(() => {
      btn.fullsong.hidden = true;
      lastFullSong = null;
    }, ms);
  }
  const PB = S.boards;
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
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>';
  const PLUS_ICON =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  const OFF_ICON =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M6.5 17.5l11-11"/></svg>';
  const LOCK_ICON =
    '<svg aria-hidden="true" class="lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  const TICK_ICON =
    '<svg aria-hidden="true" class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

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

  function closeAllPops(except) {
    if (except !== pop) closePop();
    if (except !== tpop) closeTPop();
    if (except !== cpop) closeCPop();
    if (except !== fpop) closeFPop();
  }

  function popOpen() {
    return !pop.hidden;
  }

  function openPop() {
    closeAllPops(pop);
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
  // Clicks elsewhere in the bar close whichever popover is open (page clicks go through window capture).
  root.addEventListener('pointerdown', (e) => {
    const path = e.composedPath();
    if (popOpen() && !path.includes(pop) && !path.includes(btn.board)) closePop();
    if (tpopOpen() && !path.includes(tpop) && !path.includes(countEl)) closeTPop();
    if (cpopOpen() && !path.includes(cpop) && !path.includes(btn.dest)) closeCPop();
    if (fpopOpen() && !path.includes(fpop) && !path.includes(btn.fmt)) closeFPop();
  });

  // ---------------------------------------------------------------------------
  // Your picks: everything on the list, from every tab, by site and page
  // ---------------------------------------------------------------------------
  const HISTORY_KEY = 'pinpickHistory';
  let savedHistoryIds = new Set();
  function loadHistoryIds(list) {
    const ids = new Set();
    for (const entry of Array.isArray(list) ? list : []) {
      if (!entry) continue;
      if (typeof entry === 'string') ids.add(entry);
      else {
        if (entry.id) ids.add(entry.id);
        if (entry.itemId) ids.add(entry.itemId);
        if (Array.isArray(entry.items)) {
          for (const it of entry.items) {
            if (it && it.id) ids.add(it.id);
          }
        }
      }
    }
    savedHistoryIds = ids;
    if (tpopOpen()) {
      tShown = '';
      paintTPop();
    }
  }

  const tpop = $('.tpop');
  const tList = $('.tlist');
  const tSites = $('.tsites');
  let tSite = ''; // show one site's picks, or '' for all
  let tShown = ''; // what's drawn now, so nothing flickers when nothing changed
  const X_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const VID_ICON = '<svg aria-hidden="true" class="vid" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l12-7.5z"/></svg>';

  function tpopOpen() {
    return !tpop.hidden;
  }
  function openTPop() {
    if (!state.tray.size || state.busy || !countEl.classList.contains('can')) return;
    closeAllPops(tpop);
    hintEl.classList.remove('show');
    tSite = '';
    tShown = '';
    tpop.hidden = false;
    countEl.setAttribute('aria-expanded', 'true');
    paintTPop();
  }
  function closeTPop() {
    if (tpop.hidden) return;
    tpop.hidden = true;
    countEl.setAttribute('aria-expanded', 'false');
  }
  function dropPicks(ids) {
    ids.forEach((id) => state.tray.delete(id));
    loadTray([...state.tray.values()]);
    persist();
  }

  // A small version of the picture where the site has one.
  const smallSrc = (it) =>
    String(it.poster || it.src || '')
      .replace(/(i\.pinimg\.com\/)(?:originals|\d+x\d*(?:_RS)?)\//, '$1236x/')
      .replace(/(pbs\.twimg\.com\/.*[?&]name=)\w+/, '$1small');
  const linkOf = (it) => {
    const link = it.link || (/^\d+$/.test(String(it.pinId || '')) ? `https://www.pinterest.com/pin/${it.pinId}/` : it.page);
    return /^https:\/\//.test(link || '') ? link : null;
  };
  function thumb(it) {
    const cell = document.createElement('div');
    const savedRec = !it._err && (savedRecordForItem(it) || (savedHistoryIds.has(it.id) ? {} : null));
    const wasSaved = !!savedRec;
    const savedWhere =
      savedRec && (savedRec.folder || savedRec.file)
        ? globalThis.PinpickDedupe
          ? PinpickDedupe.whereLabel(savedRec)
          : savedRec.folder || savedRec.file
        : '';
    cell.className = `tpick${it._err ? ' failed' : ''}`;
    const a = document.createElement('a');
    const link = linkOf(it);
    if (link) Object.assign(a, { href: link, target: '_blank', rel: 'noreferrer' });
    const name = String(it.text || it.title || it.alt || S.item).split('\n')[0].slice(0, 90);
    const savedNote = wasSaved ? (savedWhere ? ` · Already saved in ${savedWhere}` : ' · Already saved before') : '';
    const baseTitle = `${it.handle ? `@${it.handle}: ` : ''}${name}${savedNote}${link ? '\nOpen in a new tab' : ''}`;
    a.title = it._err ? `Failed: ${it._err}\n${baseTitle}` : baseTitle;
    const img = new Image();
    img.alt = name;
    const src = smallSrc(it);
    // Some sites don't let their pictures show on another site: Pinpick fetches a copy then.
    img.onerror = async () => {
      img.onerror = () => a.replaceChildren(SITE_NAMES[siteOf(it)] || '');
      const r = await chrome.runtime.sendMessage({ type: 'pinpick:thumb', url: src }).catch(() => null);
      if (r && r.data) img.src = r.data;
      else img.onerror();
    };
    if (src) img.src = src;
    else img.onerror();
    a.append(img);
    const x = document.createElement('button');
    x.innerHTML = X_ICON;
    x.title = 'Take it off the list';
    x.setAttribute('aria-label', `Remove ${name}`);
    x.addEventListener('click', () => dropPicks([it.id]));
    cell.append(a, x);
    if (wasSaved) {
      const tag = document.createElement('span');
      tag.className = 'was-saved';
      tag.setAttribute('aria-hidden', 'true');
      tag.textContent = 'Saved';
      x.before(tag);
    }
    if (it.isVideo) x.insertAdjacentHTML('beforebegin', VID_ICON);
    return cell;
  }

  function paintTPop() {
    const all = [...state.tray.values()];
    const count = new Map();
    all.forEach((it) => count.set(siteOf(it), (count.get(siteOf(it)) || 0) + 1));
    if (!count.has(tSite)) tSite = '';
    const now = `${tSite}|${all.map((it) => {
      const rec = savedRecordForItem(it);
      return `${it.id}:${it._err || ''}:${savedHistoryIds.has(it.id) ? 1 : 0}:${rec ? `${rec.folder || ''}|${rec.file || ''}` : ''}`;
    }).join()}`;
    if (now === tShown) return;
    tShown = now;

    tSites.hidden = count.size < 2;
    tSites.replaceChildren(
      ...[['', all.length], ...count].map(([site, n]) => {
        const b = document.createElement('button');
        b.textContent = `${site ? SITE_NAMES[site] || site : 'All'} ${n}`;
        b.classList.toggle('sel', site === tSite);
        b.setAttribute('aria-pressed', String(site === tSite));
        b.addEventListener('click', () => {
          tSite = site;
          paintTPop();
        });
        return b;
      })
    );

    // One group per page you picked from, the latest first.
    const groups = new Map();
    for (const it of all) {
      if (tSite && siteOf(it) !== tSite) continue;
      const topic = it.topic || String(it.folder || '').replace(/ \d{4}-\d{2}-\d{2}$/, '') || 'Pins';
      const key = `${siteOf(it)}|${topic}`;
      if (!groups.has(key)) groups.set(key, { site: siteOf(it), topic, items: [] });
      groups.get(key).items.push(it);
    }
    const act = (label, title, go) => {
      const b = document.createElement('button');
      Object.assign(b, { textContent: label, title });
      b.addEventListener('click', go);
      return b;
    };
    const top = tList.scrollTop;
    tList.replaceChildren(
      ...[...groups.values()].reverse().map(({ site, topic, items }) => {
        const group = document.createElement('div');
        group.className = 'tgroup';
        const head = document.createElement('div');
        head.className = 'thead';
        const where = document.createElement('div');
        where.className = 'where';
        where.innerHTML = `<b>${escHtml(SITE_NAMES[site] || site)}</b> · ${escHtml(topic)} · ${items.length}`;
        head.append(where, act('Remove', 'Take these off the list', () => dropPicks(items.map((it) => it.id))));
        if (groups.size > 1) head.append(act('Download', 'Download only these', () => download(items)));
        const grid = document.createElement('div');
        grid.className = 'tgrid';
        grid.append(...[...items].reverse().map(thumb));
        group.append(head, grid);
        return group;
      })
    );
    tList.scrollTop = top;
  }

  // ---------------------------------------------------------------------------
  // Where picks go: a folder per search (the usual), or a collection the user named.
  // ---------------------------------------------------------------------------
  let destPrefs = {
    layout: 'search-date',
    collection: '',
    collections: [],
    prevLayout: '',
    root: 'Pinterest Pins',
    rootX: 'X Posts',
    rootInstagram: 'Instagram',
    rootYouTube: 'YouTube',
    place: '',
    ytFormat: 'mp4',
    ytVideoQuality: 'max',
    ytCompatible: true,
    ytAudioQuality: '320',
    skipDuplicates: true,
  };
  const OWN_ROOT = { x: 'rootX', instagram: 'rootInstagram', youtube: 'rootYouTube' }[S.id]; // Pinterest uses the main folder
  const cpop = $('.cpop');
  const cFind = $('.cfind');
  const cList = $('.clist');
  let cRows = [];
  let cHi = -1;
  const FOLDER_ICON =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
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
  const cNote = cpop.querySelector('.cnote');
  const cSync = cpop.querySelector('.sync-link');
  let chosenFolder = { has: false }; // the folder picked in settings: { has, name, permission }
  const isCollection = () => destPrefs.layout === 'collection';
  const collectionName = () => String(destPrefs.collection || '').trim() || 'Collection';
  const usesChosen = () => chosenFolder.has && !chosenFolder.same && destPrefs.place !== 'downloads';
  function setDestPrefs(st) {
    st = st || {};
    destPrefs = {
      layout: st.layout || 'search-date',
      collection: st.collection || '',
      collections: Array.isArray(st.collections) ? st.collections : [],
      prevLayout: st.prevLayout || '',
      root: st.root || 'Pinterest Pins',
      rootX: st.rootX || 'X Posts',
      rootInstagram: st.rootInstagram || 'Instagram',
      rootYouTube: st.rootYouTube || 'YouTube',
      place: st.place || '',
      ytFormat: st.ytFormat === 'mp3' ? 'mp3' : 'mp4',
      ytVideoQuality: st.ytVideoQuality || 'max',
      ytCompatible: st.ytCompatible !== false,
      ytAudioQuality: st.ytAudioQuality || '320',
      skipDuplicates: st.skipDuplicates !== false,
    };
  }
  // X and Instagram picks get their own folder. Collections hold picks from every site, so they stay in the main one.
  const siteRoot = () => (OWN_ROOT && !isCollection() ? destPrefs[OWN_ROOT] : destPrefs.root);
  const siteFolder = () => String(siteRoot()).split('/').filter(Boolean);
  function destLabel() {
    if (isCollection()) return collectionName();
    if (destPrefs.layout === 'date') return today();
    if (destPrefs.layout === 'none') return usesChosen() && !OWN_ROOT ? chosenFolder.name : siteFolder().pop() || 'Pinterest Pins';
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
    closeAllPops(cpop);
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
    const base = usesChosen() ? [chosenFolder.name, ...(OWN_ROOT && !isCollection() ? siteFolder() : [])] : ['Downloads', ...siteFolder()];
    const parts = folder ? [...base, folder] : base;
    cPath.innerHTML = parts.map((x, i) => (i === parts.length - 1 ? `<b>${escHtml(x)}</b>` : escHtml(x))).join(' › ');

    cLayouts.innerHTML = Object.entries(LAYOUTS).map(([k, [label, title]]) => seg(k, k === layout, label, title)).join('');
    cPlaces.innerHTML =
      seg('downloads', !usesChosen(), 'Downloads', "Your browser's download folder") +
      (chosenFolder.has && !chosenFolder.same
        ? seg('chosen', usesChosen(), chosenFolder.name, `The folder you chose: ${chosenFolder.name}`)
        : seg('choose', false, 'Choose a folder…', 'Pick any folder, like one in Pictures or iCloud Drive'));
    const needsOk = usesChosen() && chosenFolder.permission !== 'granted';
    cNote.classList.toggle('warn', needsOk);
    const rootName = String(destPrefs.root || '').split('/').filter(Boolean).pop() || 'Pinterest Pins';
    cNote.textContent = needsOk
      ? 'Your browser wants your OK to use this folder again. Click it above. Until then, picks go to Downloads.'
      : usesChosen()
        ? "Browsers can't open a folder you chose. For Show in Finder, switch to Downloads."
        : !chosenFolder.has && destPrefs.collections.length > 0
          ? `Show in Finder works after every download. Choose your ${rootName} folder once to also list its existing folders above.`
          : 'Show in Finder works after every download.';
    if (cSync) cSync.hidden = !chosenFolder.needsFolderSync;

    const q = cFind.value.trim();
    const cur = isCollection() ? collectionName() : '';
    const recent = [];
    const onDisk = chosenFolder.folders || null;
    const savedNames = new Set(
      [destPrefs.collection, ...destPrefs.collections].map((c) => String(c || '').trim().toLowerCase()).filter(Boolean)
    );
    const onDiskSet = onDisk ? new Set(onDisk.map((f) => f.toLowerCase())) : null;
    [destPrefs.collection, ...destPrefs.collections].forEach((c) => {
      let n = String(c || '').trim();
      // When Pinpick can see your folders, spell it as on disk, and leave out ones you've since removed.
      const there = onDisk && onDisk.find((f) => f.toLowerCase() === n.toLowerCase());
      if (there) n = there;
      else if (onDisk && n !== cur) return;
      if (n && !recent.some((r) => r.toLowerCase() === n.toLowerCase())) recent.push(n);
    });
    [...(onDisk || [])].sort((a, b) => a.localeCompare(b)).forEach((f) => recent.includes(f) || recent.push(f));
    cRows = [];
    const row = (name, icon, label, isNew = false) => {
      cRows.push(name);
      const i = cRows.length - 1;
      const low = name.toLowerCase();
      const isCur = !!cur && low === cur.toLowerCase();
      const canRemove = !isNew && !isCur && savedNames.has(low) && (!onDiskSet || !onDiskSet.has(low));
      const trail = isCur
        ? TICK_ICON
        : canRemove
          ? `<button type="button" class="rm-coll" aria-label="Remove ${escHtml(name)} from list" title="Remove from list (doesn’t delete the folder on disk)">${X_ICON}</button>`
          : '';
      return `<div class="row coll${i === cHi ? ' hi' : ''}" data-row="${i}" role="option" aria-selected="${isCur}" tabindex="0"><span class="thumb">${icon}</span><span class="name">${label}</span>${trail}</div>`;
    };
    let html = '';
    if (q && !recent.some((c) => c.toLowerCase() === q.toLowerCase())) html += row(q, PLUS_ICON, `New collection “${escHtml(q)}”`, true);
    html += recent.filter((c) => c.toLowerCase().includes(q.toLowerCase())).map((c) => row(c, FOLDER_ICON, escHtml(c))).join('');
    cList.innerHTML = html || `<div class="cnote">Type a name to gather picks from any search into one folder, like an offline board.</div>`;
  }

  // Change some settings without touching the rest. change(current) returns the new values.
  async function patchSettings(change) {
    try {
      const st = (await chrome.storage.local.get('pinpickSettings')).pinpickSettings || {};
      const next = { ...st, ...change(st) };
      await chrome.storage.local.set({ pinpickSettings: next });
      const prevSkip = destPrefs.skipDuplicates;
      const prevFmt = destPrefs.ytFormat;
      setDestPrefs(next);
      if (destPrefs.skipDuplicates !== prevSkip || destPrefs.ytFormat !== prevFmt) refreshSavedBadges();
      render();
      if (cpopOpen()) paintCPop();
      if (fpopOpen()) paintFPop();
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
  async function removeCollection(raw) {
    const name = String(raw || '').trim();
    if (!name) return;
    const low = name.toLowerCase();
    cHi = -1;
    await patchSettings((st) => {
      const collections = (st.collections || []).filter((c) => String(c || '').trim().toLowerCase() !== low);
      const sameCur = String(st.collection || '').trim().toLowerCase() === low;
      return {
        collections,
        ...(sameCur ? { collection: '', ...(st.layout === 'collection' ? { layout: st.prevLayout || 'search-date' } : {}) } : {}),
      };
    });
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
    const rm = e.target.closest('.rm-coll');
    if (rm) {
      e.stopPropagation();
      const rowEl = rm.closest('.row');
      if (rowEl) removeCollection(cRows[Number(rowEl.dataset.row)]);
      return;
    }
    const b = e.target.closest('.row');
    if (b) pickCollection(cRows[Number(b.dataset.row)]);
  });
  cFind.addEventListener('input', () => {
    cHi = cFind.value.trim() ? 0 : -1;
    paintCPop();
  });
  ['keydown', 'keyup', 'keypress'].forEach((type) =>
    cpop.addEventListener(type, (e) => {
      e.stopPropagation(); // keep the site's shortcuts out of the name box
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
      } else if (e.key === 'Enter' || (e.key === ' ' && e.target.classList.contains('coll'))) {
        if (e.target.classList.contains('coll')) {
          e.preventDefault();
          pickCollection(cRows[Number(e.target.dataset.row)]);
          return;
        }
        if (e.target !== cFind) return; // a focused button handles its own Enter
        e.preventDefault();
        if (cHi >= 0) pickCollection(cRows[cHi]);
        else if (cFind.value.trim()) pickCollection(cRows[0]);
      }
    })
  );
  // YouTube: MP4 or MP3, and how good. The choice is saved as a setting, so it is kept next time.
  const fpop = $('.fpop');
  const fFmts = $('.fmts');
  const fVideo = fpop.querySelector('.fsec[data-sec="video"]');
  const fAudio = fpop.querySelector('.fsec[data-sec="audio"]');
  const fVQuals = fpop.querySelector('.vquals');
  const fAQuals = fpop.querySelector('.aquals');
  const fCompat = fpop.querySelector('.ytcompat');
  const fNote = fpop.querySelector('.fnote');
  const fN = $('.fpop-n');
  const fmtName = btn.fmt.querySelector('.fname');
  const V_QUALS = [
    ['max', 'Max', 'Best quality YouTube has'],
    ['2160', '4K', '2160p (4K)'],
    ['1440', '1440p', '1440p'],
    ['1080', '1080p', '1080p'],
    ['720', '720p', '720p'],
    ['480', '480p', '480p'],
    ['360', '360p', '360p'],
  ];
  const A_QUALS = [
    ['320', '320k', '320 kbps'],
    ['256', '256k', '256 kbps'],
    ['192', '192k', '192 kbps'],
    ['128', '128k', '128 kbps'],
  ];
  const fmtOf = () => (destPrefs.ytFormat === 'mp3' ? 'mp3' : 'mp4');
  const vqOf = () => (V_QUALS.some(([v]) => v === destPrefs.ytVideoQuality) ? destPrefs.ytVideoQuality : 'max');
  const aqOf = () => (A_QUALS.some(([v]) => v === destPrefs.ytAudioQuality) ? destPrefs.ytAudioQuality : '320');
  const vqLabel = (vq) => (vq === 'max' ? 'Max' : vq === '2160' ? '4K' : `${vq}p`);
  const ytCountNow = () => [...state.tray.values()].filter((it) => siteOf(it) === 'youtube').length;

  function paintFmt(count = ytCountNow()) {
    const fmt = fmtOf();
    const vq = vqOf();
    const aq = aqOf();
    fmtName.textContent = fmt === 'mp3' ? `MP3 ${aq}k` : `MP4 ${vqLabel(vq)}`;
    btn.fmt.classList.toggle('on', fmt === 'mp3');
    const what = fmt === 'mp3' ? `MP3 at ${aq} kbps` : `MP4 at ${vq === 'max' ? 'the best quality' : vqLabel(vq)}`;
    btn.fmt.title = `${count ? `${count} YouTube video${count > 1 ? 's' : ''}: ` : 'Save YouTube videos as '}${what}. Click to change.`;
  }

  function fpopOpen() {
    return !fpop.hidden;
  }
  function paintFPop() {
    const fmt = fmtOf();
    const vq = vqOf();
    const aq = aqOf();
    const n = ytCountNow();
    fN.textContent = n ? `${n} video${n > 1 ? 's' : ''}` : '';
    const seg = (key, label, title) =>
      `<button data-fmt="${key}" class="${fmt === key ? 'sel' : ''}" aria-pressed="${fmt === key}" title="${escHtml(title)}"><span class="t">${escHtml(label)}</span></button>`;
    fFmts.innerHTML = seg('mp4', 'MP4 video', 'Picture and sound together, in MP4') + seg('mp3', 'MP3 audio', 'Just the sound, as MP3');
    fVQuals.innerHTML = V_QUALS.map(
      ([value, label, title]) =>
        `<button data-q="${value}" class="${vq === value ? 'sel' : ''}" aria-pressed="${vq === value}" title="${escHtml(title)}">${escHtml(label)}</button>`
    ).join('');
    fAQuals.innerHTML = A_QUALS.map(
      ([value, label, title]) =>
        `<button data-q="${value}" class="${aq === value ? 'sel' : ''}" aria-pressed="${aq === value}" title="${escHtml(title)}">${escHtml(label)}</button>`
    ).join('');
    const compat = destPrefs.ytCompatible !== false;
    if (fCompat) fCompat.setAttribute('aria-checked', String(compat));
    if (fNote) {
      fNote.textContent = compat
        ? 'Plays in Finder Quick Look, QuickTime & editors everywhere (H.264, up to 1080p).'
        : 'Allows 1440p & 4K (AV1). Plays in Quick Look on M3+ Macs, or in VLC / IINA.';
    }
    fVideo.hidden = fmt !== 'mp4';
    fAudio.hidden = fmt !== 'mp3';
  }
  function openFPop() {
    closeAllPops(fpop);
    hintEl.classList.remove('show');
    fpop.hidden = false;
    btn.fmt.setAttribute('aria-expanded', 'true');
    paintFPop();
  }
  function closeFPop() {
    if (fpop.hidden) return;
    fpop.hidden = true;
    btn.fmt.setAttribute('aria-expanded', 'false');
  }
  fFmts.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && b.dataset.fmt) patchSettings(() => ({ ytFormat: b.dataset.fmt }));
  });
  fVQuals.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !b.dataset.q) return;
    const q = b.dataset.q;
    patchSettings(() => (q === '2160' || q === '1440' ? { ytVideoQuality: q, ytCompatible: false } : { ytVideoQuality: q }));
  });
  if (fCompat) {
    fCompat.addEventListener('click', () => {
      const next = destPrefs.ytCompatible === false;
      patchSettings((st) => ({
        ytCompatible: next,
        ...(next && (st.ytVideoQuality === '2160' || st.ytVideoQuality === '1440') ? { ytVideoQuality: 'max' } : {}),
      }));
    });
  }
  fAQuals.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && b.dataset.q) patchSettings(() => ({ ytAudioQuality: b.dataset.q }));
  });
  ['keydown', 'keyup', 'keypress'].forEach((type) =>
    fpop.addEventListener(type, (e) => {
      e.stopPropagation(); // keep the site's shortcuts out of the menu
      if (type === 'keydown' && e.key === 'Escape') {
        e.preventDefault();
        closeFPop();
        btn.fmt.focus({ preventScroll: true });
      }
    })
  );

  let historySeen = false;
  try {
    chrome.storage.local.get([CHOICE_KEY, 'pinpickSettings', HISTORY_KEY, SAVED_INDEX_KEY]).then((r) => {
      choices = r[CHOICE_KEY] || {};
      const st = r.pinpickSettings || {};
      boardPrefs = { boardSecret: st.boardSecret !== false, boardAuto: st.boardAuto === true };
      setDestPrefs(st);
      if (!historySeen) loadHistoryIds(r[HISTORY_KEY]);
      if (!savedIndexSeen) {
        const idx = r[SAVED_INDEX_KEY];
        savedIndex = idx && typeof idx === 'object' ? idx : {};
      }
      refreshSavedBadges();
      render();
      loadChosenFolder();
    });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch[CHOICE_KEY]) choices = ch[CHOICE_KEY].newValue || {};
      if (ch[HISTORY_KEY]) {
        historySeen = true;
        loadHistoryIds(ch[HISTORY_KEY].newValue);
      }
      if (ch[SAVED_INDEX_KEY]) {
        savedIndexSeen = true;
        const idx = ch[SAVED_INDEX_KEY].newValue;
        savedIndex = idx && typeof idx === 'object' ? idx : {};
        refreshSavedBadges();
      }
      if (ch.pinpickSettings) {
        const prevSkip = destPrefs.skipDuplicates;
        const prevFmt = destPrefs.ytFormat;
        const st = ch.pinpickSettings.newValue || {};
        boardPrefs = { boardSecret: st.boardSecret !== false, boardAuto: st.boardAuto === true };
        setDestPrefs(st);
        if (destPrefs.skipDuplicates !== prevSkip || destPrefs.ytFormat !== prevFmt) refreshSavedBadges();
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
      if (state.stopping) break;
      if (i) await sleep(1100 + Math.random() * 900);
      if (state.stopping) break;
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

  // A sound's own page: save the whole sound, without touching the picks.
  function saveSound() {
    const pick = S.pageSound && S.pageSound();
    if (pick) download([{ ...pick, site: S.id, topic: 'Sounds', folder: `Sounds ${today()}`, day: today() }]);
  }

  async function download(only, { forceDuplicate = false } = {}) {
    const items = only || [...state.tray.values()];
    if (!items.length || state.busy) return;
    items.forEach((it) => {
      if (it._err) delete it._err;
      const inTray = state.tray.get(it.id);
      if (inTray && inTray._err) delete inTray._err;
    });
    const topic = currentTopic();
    const choice = canBoards() ? choiceFor(topic) : null;
    // Only real pins can be saved to a board, and not twice to the same one.
    const pinItems = choice
      ? items.filter((it) => /^\d+$/.test(String(it.pinId || '')) && !(choice.id && it.savedTo === choice.id))
      : [];
    closeAllPops();
    clearPendingDup();
    state.busy = true;
    state.stopping = false;
    clearTimeout(flashTimer);
    flashTimer = null;
    countEl.title = '';
    btn.reveal.hidden = true;
    btn.fullsong.hidden = true;
    clearTimeout(fullSongTimer);
    lastFullSong = null;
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
      res = await chrome.runtime.sendMessage({ type: 'pinpick:download', items, forceDuplicate });
    } catch (err) {
      res = { ok: false, error: String((err && err.message) || err) };
    }
    const pins = await toBoard;
    state.busy = false;
    state.stopping = false;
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
      // Remove what saved and what was skipped as already saved (keeping failed, cancelled, or newly picked items).
      if (Array.isArray(res.savedIds) || Array.isArray(res.skippedIds)) {
        (Array.isArray(res.savedIds) ? res.savedIds : []).forEach((id) => state.tray.delete(id));
        (Array.isArray(res.skippedIds) ? res.skippedIds : []).forEach((id) => state.tray.delete(id));
      } else if (!res.failed && !res.cancelled) {
        items.forEach((it) => state.tray.delete(it.id));
      }
      (Array.isArray(res.failedIds) ? res.failedIds : []).forEach((id) => {
        const it = state.tray.get(id);
        if (it) it._err = (res.errors && res.errors[id]) || res.error || 'Could not save';
      });
      // Part of a carousel is saved: Retry only needs the other slides.
      Object.entries(res.savedSlides || {}).forEach(([id, slides]) => {
        const it = state.tray.get(id);
        if (it) it.savedSlides = [...new Set([...(it.savedSlides || []), ...slides])];
      });
      loadTray([...state.tray.values()]);
      persist();

      const skippedCount = Number(res.skipped) || 0;
      if (skippedCount > 0 && !res.saved && !res.failed && !res.cancelled) {
        fill.style.transform = 'scaleX(0)';
        const skippedIdSet = new Set(Array.isArray(res.skippedIds) ? res.skippedIds : []);
        const skippedItems = skippedIdSet.size ? items.filter((it) => skippedIdSet.has(it.id)) : items;
        const firstRec = (Array.isArray(res.skippedInfo) && res.skippedInfo[0]) || savedRecordForItem(skippedItems[0]) || {};
        showDuplicateNotice(firstRec, {
          items: skippedItems,
          count: skippedCount,
          records: Array.isArray(res.skippedInfo) ? res.skippedInfo : null,
        });
        loadChosenFolder();
        return;
      }

      if (res.cancelled || !res.saved || res.failed) {
        fill.style.transform = 'scaleX(0)';
      } else {
        fill.style.transform = 'scaleX(1)';
        bar.classList.add('finished');
        setTimeout(() => {
          bar.classList.remove('finished');
          fill.style.transform = 'scaleX(0)';
        }, 1600);
      }

      const k = res.kinds || {};
      const extras = [];
      if (k.video) extras.push(`${k.video} video${k.video > 1 ? 's' : ''}`);
      if (k.mp3) extras.push(`${k.mp3} MP3${k.mp3 > 1 ? 's' : ''}`);
      if (k.gif) extras.push(`${k.gif} GIF${k.gif > 1 ? 's' : ''}`);
      if (res.sounds) extras.push(`${res.sounds} sound${res.sounds > 1 ? 's' : ''}`);
      const detail = extras.length ? ` · ${extras.join(', ')}` : '';
      const skipNote = skippedCount > 0 ? ` · ${skippedCount} already saved` : '';
      // Keep the message and Show in Finder up for the same time, so nothing shifts under the cursor.
      const hold = res.saved ? 10000 : 6000;
      if (res.cancelled) {
        const stopped = res.saved ? `Stopped · Saved ${res.saved}${detail}` : 'Stopped';
        flash(`${stopped}${res.failed ? ` · ${res.failed} failed` : ''}${skipNote}${pinNote}`, 'warn', hold);
      } else if (res.failed) {
        flash(`Saved ${res.saved}${detail} · ${res.failed} failed${skipNote}${pinNote}`, 'warn', hold);
        if (res.error) countEl.title = res.error;
      } else if (k.still) flash(`Saved ${res.saved}${detail} · ${k.still} as still${skipNote}${pinNote}`, 'warn', hold);
      else if (res.silent) flash(`Saved ${res.saved}${detail} · ${res.silent} without sound${skipNote}${pinNote}`, 'warn', hold);
      else if (pinWarn) flash(`Saved ${res.saved}${detail}${skipNote}${pinNote}`, 'warn', hold);
      else if (res.folderNeedsOk) {
        flash(`Saved ${res.saved}${detail}${skipNote}${pinNote} · to Downloads`, 'warn', hold);
        countEl.title = `Pinpick needs your OK to use “${res.folder}” again (browsers ask after a restart), so these went to Downloads. Reconnect it and the next ones go there.`;
      } else if (res.flatNew) {
        flash(`Saved ${res.saved}${detail}${skipNote}${pinNote} · straight to Downloads`, 'warn', hold);
        countEl.title =
          "This browser saves every download straight into its download folder and skips the folders Pinpick asks for. Pinpick now names files after their search (\"ui animation 2026-12-18 – 01_….jpg\") so each batch stays together. Or choose a folder for Pinpick and it keeps real folders.";
      } else if (res.inFolder) {
        const where = (res.folderPath || res.folder || '').split('/').slice(-2).join(' › ');
        flash(`Saved ${res.saved}${detail}${skipNote}${pinNote} → ${escHtml(where)} ✓`, 'ok', hold);
        countEl.title = `In your folder: ${res.folderPath || res.folder}`;
      }
      else flash(`Saved ${res.saved}${detail}${skipNote}${pinNote} ✓`, 'ok', hold);
      lastSavedId = res.lastDownloadId ?? null;
      loadChosenFolder(); // a new collection, or a location Pinpick just learned about
      // The next step: reconnect the folder, offer one where folders get dropped, or Show in Finder.
      if (res.folderNeedsOk) showReveal(hold, 'reconnect');
      else if (res.flat && !res.folder) showReveal(hold, 'choosefolder');
      else if (res.saved && lastSavedId != null) showReveal(hold);
      if (res.fullSong) showFullSong(res.fullSong, hold);
    } catch (err) {
      fill.style.transform = 'scaleX(0)';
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
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'pinpick:yt-player' && S.fetchPlayer) {
      S.fetchPlayer(msg).then(
        (r) => sendResponse(r),
        (err) => sendResponse({ ok: false, error: String((err && err.message) || err) })
      );
      return true;
    }
    if (msg.type === 'pinpick:yt-search' && S.searchYouTube) {
      S.searchYouTube(msg).then(
        (r) => sendResponse(r),
        (err) => sendResponse({ ok: false, error: String((err && err.message) || err) })
      );
      return true;
    }
    if (msg.type === 'pinpick:toggle') setActive(!state.active);
    else if (msg.type === 'pinpick:site-off' && msg.site === S.id) document.dispatchEvent(new CustomEvent('pinpick:shutdown'));
    else if (msg.type === 'pinpick:progress' && state.busy) setProgress(msg.done, msg.total, msg);
  });

  try {
    chrome.runtime.sendMessage({ type: 'pinpick:hello', version: VERSION }).catch(() => {});
  } catch (_) {}
  currentTopic();
  render();
  // Guided handoff from Sounds: open YouTube search straight in Select mode with MP3 ready.
  if (S.id === 'youtube') {
    try {
      chrome.storage.local.get('pinpickYtHandoff').then(({ pinpickYtHandoff: h }) => {
        if (!h || !h.at || Date.now() - h.at > 20000) return;
        chrome.storage.local.remove('pinpickYtHandoff').catch(() => {});
        if (!state.active) setActive(true);
        flash('Pick the song to save as <b>MP3</b>', 'ok', 3600);
      });
    } catch (_) {}
  }
})();
