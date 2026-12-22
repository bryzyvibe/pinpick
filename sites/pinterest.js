// Pinterest for Pinpick: how to find pins on the page and what to know about each one.
// content.js does everything else (select mode, the bar, downloads) and is the same for every site.
// Every file like this sets globalThis.PinpickSite; see sites/x.js for another.
(() => {
  'use strict';
  const TILE_SELECTOR = '[data-grid-item="true"], [data-test-id="pin"]';
  const VIDEO_SELECTOR = 'video:not(.pinpick-preview)';
  const MEDIA_SELECTOR = `img[src*="pinimg.com"], ${VIDEO_SELECTOR}`;

  // The search or board in an address, for the folder name. null: keep the one you came from.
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

  function mediaSrc(el) {
    if (!el) return null;
    if (el.tagName === 'VIDEO') return el.getAttribute('poster') || null;
    return bestSrc(el);
  }

  function hashOf(url) {
    const m = url && url.match(/\/([0-9a-f]{16,})(?:\.\d+)?\.[a-z0-9]+(?:$|\?)/i);
    return m ? m[1] : null;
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

  // The tile's video address, read from Pinterest's own page data by pinterest-page.js (instant, no network).
  function videoUrlOf(tile) {
    if (!tile || !tile.matches || !tile.matches(TILE_SELECTOR)) return '';
    tile.setAttribute('data-pinpick-ask', '');
    document.dispatchEvent(new CustomEvent('pinpick:annotate'));
    tile.removeAttribute('data-pinpick-ask');
    return tile.getAttribute('data-pinpick-v') || '';
  }

  // The pin's title, read from Pinterest's own page data by pinterest-page.js.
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

  function closeupPinId() {
    const m = location.pathname.match(/^\/pin\/([^/?#]+)/);
    return m ? m[1] : null;
  }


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

  // What Pinpick remembers about a pick (content.js adds the folder and the day).
  function describe(scope, media, pinId = pinIdOf(scope)) {
    const video = scope.querySelector(VIDEO_SELECTOR);
    const poster = video && /pinimg\.com/.test(video.getAttribute('poster') || '') ? video.getAttribute('poster') : null;
    // Prefer a real still (img) for the picture; fall back to the video poster.
    const img = media && media.tagName === 'IMG' ? media : scope.querySelector('img[src*="i.pinimg.com"]');
    return {
      pinId,
      src: (img && bestSrc(img)) || poster || mediaSrc(media),
      poster,
      videoUrl: videoUrlOf(scope) || null,
      isVideo: isVideoTile(scope),
      alt: (img && img.alt) || '',
      title: titleOf(scope) || usefulAlt(img && img.alt),
    };
  }

  globalThis.PinpickSite = {
    id: 'pinterest',
    name: 'Pinterest',
    item: 'pin',
    items: 'pins',
    mediaSelector: MEDIA_SELECTOR,
    // Only Pinterest's own media counts, not a video from somewhere else on the page.
    isMedia: (el) => el.tagName !== 'VIDEO' || /pinimg\.com/.test(el.getAttribute('poster') || '') || /pinimg\.com/.test(el.currentSrc || ''),
    tileFor: (el) => el.closest(TILE_SELECTOR) || el.closest('a[href*="/pin/"]'),
    tileId: tileIdentity,
    describe,
    isVideo: isVideoTile,
    previewUrls: (tile) => directPreviewUrls(videoUrlOf(tile)),
    openTarget: (tile) =>
      tile.querySelector('a[href*="/pin/"]') ||
      (tile.matches('a[href*="/pin/"]') ? tile : null) ||
      tile.querySelector('[role="button"], [role="link"]'),
    topicFromUrl,
    // The pin whose own page this is, and where its details are.
    pageId: closeupPinId,
    inGrid: (el) => !!el.closest('[data-grid-item]'),
    pageScope: (media) => media.closest('[data-test-id*="closeup" i]') || media.parentElement.parentElement || document.body,
    boards: globalThis.PinpickBoards,
  };
})();
