// YouTube for Pinpick: how to find videos on any YouTube page and what to know about each one.
// Same shape as sites/pinterest.js. A pick is one video (not a playlist or mix). The background
// worker asks YouTube's player service for the actual MP4 / M4A streams when saving.
(() => {
  'use strict';

  const TILE_SELECTOR = [
    'ytd-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-rich-grid-media',
    'ytd-rich-item-renderer',
    'ytd-compact-video-renderer',
    'ytd-notification-video-renderer',
    'ytd-playlist-video-renderer',
    'ytd-playlist-panel-video-renderer',
    'ytd-channel-video-player-renderer',
    'ytd-reel-item-renderer',
    'ytd-shorts-lockup-view-model',
    'yt-shorts-lockup-view-model',
    'ytm-shorts-lockup-view-model',
    'ytm-shorts-lockup-view-model-v2',
    'ytd-movie-renderer',
    'yt-lockup-view-model',
    'yt-lockup-view-model-v2',
    'ytm-video-with-context-renderer',
    'ytm-compact-video-renderer',
  ].join(',');
  const AD_SELECTOR =
    'ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer, ytd-promoted-video-renderer, ytd-display-ad-renderer, ytd-companion-slot-renderer, ytd-action-companion-ad-renderer, ytd-banner-promo-renderer, #masthead-ad, #player-ads';
  const MEDIA_SELECTOR = 'ytd-thumbnail, yt-thumbnail-view-model, yt-image, img[src*="ytimg.com"], video:not(.pinpick-preview)';
  const PREVIEW_VIDEO = 'ytd-video-preview video, #video-preview video, #inline-preview-player video';
  const SELECT_STYLE = `
    html.pinpick-on ytd-video-preview,
    html.pinpick-on #video-preview,
    html.pinpick-on #inline-preview-player,
    html.pinpick-on ytd-moving-thumbnail-renderer,
    html.pinpick-on #mouseover-overlay,
    html.pinpick-on #hover-overlays {
      display: none !important;
      pointer-events: none !important;
      visibility: hidden !important;
    }
  `;

  function stopSitePreviews() {
    document.querySelectorAll(PREVIEW_VIDEO).forEach((v) => {
      try {
        v.pause();
      } catch (_) {}
    });
  }

  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const DURATION = /\s+(?:\d+\s*(?:hours?|minutes?|seconds?)(?:,?\s*\d+\s*(?:minutes?|seconds?))*|\d{1,2}(?::\d{2}){1,2})$/i;
  const stripDuration = (s) => clean(s).replace(DURATION, '').trim();
  const useless = (s) => !s || s.length < 1 || /^(true|false|ad|ads|sponsored|promoted|mix|playlist|shorts?)$/i.test(s);

  function idFromHref(href) {
    if (!href) return '';
    const s = String(href);
    const m = s.match(/[?&]v=([\w-]{11})/) || s.match(/\/(?:shorts|live|embed)\/([\w-]{11})(?:[/?#]|$)/) || s.match(/youtu\.be\/([\w-]{11})(?:[/?#]|$)/);
    return m ? m[1] : '';
  }

  function videoIdOf(tile) {
    if (!tile || !tile.querySelectorAll) return '';
    const links = tile.querySelectorAll('a[href*="watch?v="], a[href*="/shorts/"], a[href*="/live/"], a[href*="youtu.be/"]');
    let fallback = '';
    for (const a of links) {
      const id = idFromHref(a.getAttribute('href'));
      if (!id) continue;
      const cls = typeof a.className === 'string' ? a.className : '';
      // The title or thumbnail link names the video shown by this card; other links can point at a queue.
      if (a.id === 'video-title' || a.id === 'video-title-link' || /ytLockupMetadataViewModelTitle|ytLockupViewModelContentImage|ytd-thumbnail|ytThumbnailViewModel/.test(cls)) return id;
      if (!fallback) fallback = id;
    }
    return fallback;
  }

  function badgeTexts(tile) {
    return [...tile.querySelectorAll('ytd-badge-supported-renderer .badge, ytd-badge-supported-renderer, yt-thumbnail-badge-view-model .ytBadgeShapeText, yt-thumbnail-overlay-badge-view-model .ytBadgeShapeText, .badge-style-type-ad')]
      .map((el) => clean(el.textContent))
      .filter(Boolean);
  }

  function isAd(tile) {
    if (!tile || !tile.closest) return false;
    if (tile.closest(AD_SELECTOR)) return true;
    return badgeTexts(tile).some((t) => /^(ad|ads|sponsored|promoted)$/i.test(t));
  }

  function isPlaylist(tile) {
    if (!tile || !tile.matches) return false;
    if (tile.matches('ytd-playlist-renderer, ytd-radio-renderer, ytd-grid-playlist-renderer')) return true;
    if (tile.querySelector('yt-collection-thumbnail-view-model, yt-collections-stack, ytd-playlist-thumbnail')) return true;
    return badgeTexts(tile).some((t) => /^(mix|playlist|playlists)$/i.test(t));
  }

  // The card around a thumbnail. Cards can nest (a rich item wraps a video or a whole shelf), so
  // take the innermost card that is one video, not a playlist, mix or ad.
  function tileFor(el) {
    if (!el || !el.closest) return null;
    const box = el.closest(TILE_SELECTOR);
    if (!box || isAd(box) || isPlaylist(box)) return null;
    return videoIdOf(box) ? box : null;
  }

  function titleOf(tile) {
    if (!tile || !tile.querySelector) return '';
    const look = (sel) => {
      for (const el of tile.querySelectorAll(sel)) {
        let t = clean(el.getAttribute('title')) || clean(el.textContent);
        if (!t && el.getAttribute('aria-label')) t = stripDuration(el.getAttribute('aria-label'));
        if (useless(t)) continue;
        // An aria-label like "Title 3 minutes, 34 seconds" is still a title after the duration goes.
        t = clean(t);
        if (!useless(t)) return t;
      }
      return '';
    };
    const found =
      look('#video-title-link, #video-title, yt-formatted-string#video-title') ||
      look('a.ytLockupMetadataViewModelTitle, .ytLockupMetadataViewModelHeadingReset, h3[title]') ||
      look('h3 a, h3') ||
      look('[class*="shortsLockup" i] h3, [class*="ShortsLockup" i] h3, [class*="shortsLockup" i] [title]') ||
      look('a[href*="/watch?v="][title], a[href*="/shorts/"][title], a[href*="/watch?v="][aria-label], a[href*="/shorts/"][aria-label]') ||
      '';
    if (found) return found;
    const img = tile.querySelector('img[alt]');
    const alt = img && clean(img.getAttribute('alt'));
    return alt && !useless(alt) ? alt : '';
  }

  function channelOf(tile) {
    if (!tile || !tile.querySelector) return { channel: '', handle: '' };
    const link = tile.querySelector('#channel-name a, ytd-channel-name a, #owner #channel-name a, a[href^="/@"], a[href^="/channel/"], a[href^="/c/"], a[href^="/user/"]');
    const name =
      (link && clean(link.textContent)) ||
      [...tile.querySelectorAll('.ytContentMetadataViewModelMetadataText, .ytContentMetadataViewModelMetadataTextLastPart, ytd-video-meta-block #text, #byline-container #text')]
        .map((el) => clean(el.textContent))
        .find((t) => t && !/^[•·]$/.test(t) && !/^\d[\d.,KMB]*$/.test(t) && !/ago$/i.test(t) && !/views?$/i.test(t)) ||
      '';
    const href = (link && link.getAttribute('href')) || '';
    const m = href.match(/^\/(?:@|c\/|user\/)([\w.-]+)/);
    return { channel: name, handle: m ? m[1] : '' };
  }

  function watchTitle() {
    const el = document.querySelector('ytd-watch-metadata h1 yt-formatted-string, ytd-watch-metadata h1, #title h1 yt-formatted-string');
    const t = clean(el && el.textContent) || clean(document.title.replace(/\s+-\s+YouTube$/i, ''));
    return useless(t) ? '' : t;
  }

  function watchChannel() {
    const link = document.querySelector('ytd-watch-metadata #channel-name a, #owner #channel-name a, ytd-video-owner-renderer a[href^="/@"], #above-the-fold a[href^="/@"]');
    const name = clean(link && link.textContent);
    const href = (link && link.getAttribute('href')) || '';
    const m = href.match(/^\/@([\w.-]+)/);
    return { channel: name, handle: m ? m[1] : '' };
  }

  function describe(scope, media, pageId) {
    const onWatch = !!pageId;
    const id = (() => {
      if (pageId) return String(pageId).replace(/^yt-/, '');
      const fromScope = videoIdOf(scope);
      if (fromScope) return fromScope;
      if (scope === document.body || scope === document.documentElement) return currentId();
      return '';
    })();
    const title = onWatch ? watchTitle() : titleOf(scope) || watchTitle();
    const who = onWatch ? watchChannel() : channelOf(scope);
    return {
      videoId: id,
      src: id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : null,
      poster: null,
      videoUrl: null,
      isVideo: true,
      isGif: false,
      alt: title,
      title,
      text: '', // names.js uses titleOf for YouTube
      handle: who.handle,
      channel: who.channel,
      link: id ? `https://www.youtube.com/watch?v=${id}` : null,
      pickedAt: Date.now(),
    };
  }

  function currentId() {
    const v = new URLSearchParams(location.search).get('v');
    if (v && /^[\w-]{11}$/.test(v)) return v;
    const m = location.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})(?:[/?#]|$)/);
    return m ? m[1] : '';
  }

  function topicFromUrl(href) {
    const url = new URL(href);
    const q = url.searchParams.get('search_query') || url.searchParams.get('q');
    if (q && q.trim()) return q.trim();
    const path = url.pathname;
    const parts = path.split('/').filter(Boolean).map((p) => {
      try {
        return decodeURIComponent(p);
      } catch (_) {
        return p;
      }
    });
    const first = parts[0] || '';
    if (!first) return 'Home feed';
    if (['watch', 'shorts', 'live', 'embed', 'attribution_link', 'redirect', 'results'].includes(first)) {
      // A video's page (or a search with nothing typed) keeps the search, channel or shelf you came from.
      return null;
    }
    if (first === 'feed') {
      return {
        subscriptions: 'Subscriptions',
        trending: 'Trending',
        history: 'History',
        library: 'Library',
        you: 'You',
        channels: 'Channels',
        playlists: 'Playlists',
        storefront: 'Store',
        courses: 'Courses',
      }[parts[1] || ''] || 'Feed';
    }
    if (first === 'playlist') return 'Playlist';
    if (first === 'hashtag' && parts[1]) return `#${parts[1]}`;
    if (first.startsWith('@')) return first;
    if (first === 'channel') return 'Channel';
    if (['c', 'user'].includes(first)) return parts[1] ? `@${parts[1]}` : 'Channel';
    if (['gaming', 'music', 'podcasts', 'learning', 'news', 'sports', 'fashion', 'beauty', 'food', 'travel', 'live', 'kids', 'shows', 'premium'].includes(first)) return first[0].toUpperCase() + first.slice(1);
    return null;
  }

  let cachedVisitorData = '';
  function visitorData() {
    if (cachedVisitorData) return cachedVisitorData;
    for (const script of document.scripts || []) {
      const m = script.textContent && script.textContent.match(/"VISITOR_DATA":"([^"]+)"/);
      if (m && m[1]) {
        cachedVisitorData = m[1];
        return cachedVisitorData;
      }
    }
    return '';
  }

  async function postInnertube(endpoint, msg) {
    if (!msg || typeof msg.body !== 'string') return { ok: false, error: 'No YouTube request' };
    const headers = {
      'content-type': 'application/json',
      ...(msg.headers && typeof msg.headers === 'object' ? msg.headers : {}),
    };
    let body = msg.body;
    const vd = visitorData();
    if (vd) {
      if (!headers['x-goog-visitor-id']) headers['x-goog-visitor-id'] = vd;
      try {
        const parsed = JSON.parse(body);
        if (parsed && parsed.context && parsed.context.client && !parsed.context.client.visitorData) {
          parsed.context.client.visitorData = vd;
          body = JSON.stringify(parsed);
        }
      } catch (_) {}
    }
    const credentials = msg.credentials === 'include' ? 'include' : 'omit';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        credentials,
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
        body,
      });
      if (!res.ok) return { ok: false, error: `YouTube answered HTTP ${res.status}` };
      let data;
      try {
        data = await res.json();
      } catch (_) {
        return { ok: false, error: 'YouTube sent an answer Pinpick could not read' };
      }
      return { ok: true, data };
    } catch (err) {
      const timeout = /timeout|abort/i.test(String((err && err.name) || err));
      return { ok: false, error: timeout ? 'YouTube took too long to answer' : 'Could not reach YouTube' };
    }
  }

  // Ask YouTube's player or search service from this YouTube tab (same-origin, without browser
  // cookies: non-web InnerTube clients reject signed-in cookies with HTTP 400).
  const fetchPlayer = (msg) => postInnertube('/youtubei/v1/player?prettyPrint=false', msg);
  const searchYouTube = (msg) => postInnertube('/youtubei/v1/search?prettyPrint=false', msg);

  globalThis.PinpickSite = {
    id: 'youtube',
    name: 'YouTube',
    item: 'video',
    items: 'videos',
    noTopic: 'Videos',
    mediaSelector: MEDIA_SELECTOR,
    isMedia: () => true,
    boxFor: (media) => media.closest('ytd-thumbnail, yt-thumbnail-view-model, yt-collection-thumbnail-view-model, a#thumbnail') || media,
    tileFor,
    tileId: (tile) => {
      const id = videoIdOf(tile);
      return id ? `yt-${id}` : null;
    },
    fetchPlayer,
    searchYouTube,
    describe,
    isVideo: () => true,
    noPreview: true, // hovering shouldn't start the video, and YouTube pages don't need extra player calls
    selectStyle: SELECT_STYLE,
    hoverSelector: TILE_SELECTOR,
    onToggle: (on) => {
      if (on) stopSitePreviews();
    },
    isSitePreview: (el) => !!(el && el.matches && el.matches(PREVIEW_VIDEO)),
    previewUrls: () => [],
    openTarget: (tile) =>
      tile.querySelector('#video-title-link, #video-title, a.ytLockupMetadataViewModelTitle') ||
      tile.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]'),
    topicFromUrl,
    skipInAll: (tile) => isAd(tile) || isPlaylist(tile),
    inGrid: (el) => !!el.closest('ytd-watch-next-secondary-results-renderer, ytd-comments, #secondary, ytd-rich-grid-renderer, ytd-rich-section-renderer, ytd-item-section-renderer'),
    // On a video's own page, "Add this video" saves the one being watched.
    pageId: () => {
      const id = currentId();
      return id ? `yt-${id}` : null;
    },
    pageScope: (media) => media.closest('ytd-watch-metadata, #above-the-fold, #primary-inner') || document.body,
    boards: null,
  };
})();
