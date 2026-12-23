// Instagram for Pinpick: how to find posts and reels, and what to know about each one.
// Same shape as sites/pinterest.js. A pick is a whole post: a carousel saves every photo and video in it.
(() => {
  'use strict';
  const MEDIA_SELECTOR = 'img[src*="cdninstagram.com"], img[src*="fbcdn.net"], video:not(.pinpick-preview)';
  const POST_LINK = 'a[href*="/p/"], a[href*="/reel/"]';
  const codeIn = (path) => (String(path || '').match(/\/(?:p|reel|reels)\/([\w-]{6,})(?:\/|$|\?)/) || [])[1] || '';

  // Profile pictures, stickers and icons are all smaller than this.
  function bigEnough(el) {
    const r = el.getBoundingClientRect();
    return r.width >= 100 && r.height >= 100;
  }

  // What the page knows about the post a photo or video is in. Remembered per element until the
  // element shows something else (Instagram reuses them as you scroll).
  const known = new WeakMap(); // el -> { shows, post, at }
  function lookUp(el) {
    if (!el) return null;
    const shows = `${el.currentSrc || el.src || ''}|${el.closest(POST_LINK)?.getAttribute('href') || ''}`;
    const had = known.get(el);
    if (had && had.shows === shows && ((had.post && (had.post.complete || had.post.none)) || Date.now() - had.at < 1500)) return had.post;
    let raw = null;
    const onAnswer = (e) => {
      try {
        raw = JSON.parse(e.detail);
      } catch (_) {}
    };
    document.addEventListener('pinpick:ig-post', onAnswer, { once: true });
    el.dispatchEvent(new CustomEvent('pinpick:ig-ask', { bubbles: true }));
    document.removeEventListener('pinpick:ig-post', onAnswer);
    const post = raw && (raw.none ? raw : { ...PinpickInstagram.read(raw), ad: !!raw.ad_id });
    known.set(el, { shows, post, at: Date.now() });
    return post;
  }

  function codeOf(el) {
    const post = lookUp(el);
    if (post && post.none) return '';
    if (post && post.code) return post.code;
    const link = el.closest(POST_LINK);
    if (link) return codeIn(link.getAttribute('href'));
    const article = el.closest('article');
    const own = article && article.querySelector(POST_LINK);
    if (own) return codeIn(own.getAttribute('href'));
    // A post's own page: only what's in the middle of the screen is that post.
    const r = el.getBoundingClientRect();
    return r.top < innerHeight / 2 && r.bottom > innerHeight / 2 ? codeIn(location.pathname) : '';
  }

  const mediaIn = (tile) => [...tile.querySelectorAll(MEDIA_SELECTOR)].find(bigEnough) || null;

  // The box around the picture. In a carousel the slides sit in a strip, so keep going past the
  // strip to the frame around it. On grids (Saved, Explore, Profile), 9:16 and 16:9 covers often
  // overflow their cropped 4:5/1:1 wrapper div, so fall back to that non-inline clipping frame.
  function tileFor(el) {
    if (!bigEnough(el) || el.closest('header, nav') || !codeOf(el)) return null;
    const { width, height } = el.getBoundingClientRect();
    let tile = null;
    let clipped = null;
    for (let box = el.parentElement; box && box !== document.body && !/^(ARTICLE|MAIN)$/.test(box.tagName); box = box.parentElement) {
      const r = box.getBoundingClientRect();
      if (r.height > height + 6 || (r.width > width + 6 && box.tagName !== 'UL')) break;
      const cs = getComputedStyle(box);
      if (cs.display === 'inline') continue;
      if (Math.abs(r.width - width) <= 6 && Math.abs(r.height - height) <= 6) tile = box;
      else if (box.clientWidth >= 100 && box.clientHeight >= 100 && (/hidden|clip/.test(cs.overflow + cs.overflowX + cs.overflowY) || box.closest(POST_LINK))) {
        clipped = box;
      }
    }
    return tile || clipped;
  }

  function describe(tile, media) {
    const el = media || mediaIn(tile);
    const post = (el && lookUp(el)) || {};
    const code = (el && codeOf(el)) || '';
    const link = el && el.closest(POST_LINK);
    const fromLink = ((link && link.getAttribute('href')) || location.pathname).match(/^\/([\w.]+)\/(?:p|reel)\//);
    const slides = post.slides || [];
    const first = slides[0] || {};
    const label = link && link.querySelector('svg[aria-label]')?.getAttribute('aria-label');
    const handle = post.handle || (fromLink && fromLink[1]) || '';
    return {
      src: first.src || (el && el.tagName === 'IMG' ? el.src : (el && el.poster) || null),
      poster: null,
      videoUrl: first.videoUrl || null,
      isVideo: slides.length ? !!first.isVideo : /clip|reel|video/i.test(label || '') || (!!el && el.tagName === 'VIDEO'),
      alt: first.alt || (el && el.alt) || '',
      code,
      handle,
      text: (post.text || '').slice(0, 400), // names.js makes the file name from these
      title: handle ? `@${handle}` : '',
      link: code ? `https://www.instagram.com/p/${code}/` : null,
      slides: slides.length > 1 ? slides : null,
      complete: post.complete === true, // if not, Pinpick reads the post's public page when saving
      sound: post.sound || null,
      pickedAt: Date.now(), // Instagram's file addresses stop working after a while
    };
  }

  function topicFromUrl(href) {
    const url = new URL(href);
    const parts = url.pathname.split('/').filter(Boolean).map((p) => {
      try {
        return decodeURIComponent(p);
      } catch (_) {
        return p;
      }
    });
    const [first, second, third] = parts;
    const q = url.searchParams.get('q');
    if (!first) return 'Home feed';
    if (first === 'explore') {
      if (q && q.trim()) return q.trim().replace(/^#/, '');
      return second === 'tags' && third ? third : second === 'locations' ? parts[3] || 'Location' : 'Explore';
    }
    if (first === 'reels') return second === 'audio' ? 'Reels with a sound' : 'Reels';
    if (['p', 'reel', 'stories', 'direct', 'accounts', 'notifications', 'about', 'legal'].includes(first)) return null;
    if (second === 'p' || second === 'reel') return null; // a post: keep the profile or search you came from
    if (second === 'saved') return third && third !== 'all-posts' ? third.replace(/-/g, ' ') : 'Saved';
    return /^[\w.]{1,30}$/.test(first) ? `@${first}` : null;
  }

  // On a creator's sound page: the whole sound as a pick of its own, or null.
  let pageSoundFor = { id: '', pick: null };
  function pageSound() {
    const id = (location.pathname.match(/^\/reels\/audio\/(\d+)/) || [])[1];
    if (!id) return null;
    if (pageSoundFor.id === id) return pageSoundFor.pick;
    let raw = null;
    const onAnswer = (e) => {
      try {
        raw = JSON.parse(e.detail);
      } catch (_) {}
    };
    document.addEventListener('pinpick:ig-sound', onAnswer, { once: true });
    document.dispatchEvent(new CustomEvent('pinpick:ig-ask-sound'));
    document.removeEventListener('pinpick:ig-sound', onAnswer);
    if (!raw || (!raw.song && String(raw.id) !== id)) return null; // still loading: ask again next time
    const url = `https://www.instagram.com/reels/audio/${id}/`;
    const pick = !/^https:/.test(raw.file || '') ? null : {
      id: `igs-${id}`,
      soundUrl: raw.file,
      handle: raw.artist || '',
      text: raw.title || 'Original audio',
      title: raw.artist ? `@${raw.artist}` : '',
      link: url,
      seconds: Math.round((raw.ms || 0) / 1000),
      sound: { id, kind: 'original', title: raw.title || 'Original audio', artist: raw.artist || '', trending: raw.trending, url },
    };
    pageSoundFor = { id, pick };
    return pick;
  }

  globalThis.PinpickSite = {
    id: 'instagram',
    name: 'Instagram',
    item: 'post',
    items: 'posts',
    noTopic: 'Posts', // folder for a post opened from a link
    mediaSelector: MEDIA_SELECTOR,
    isMedia: bigEnough,
    // Keep overlays on the visible tile box so cropped 9:16/16:9 covers still show the checkmark.
    boxFor: (_media, tile) => tile,
    tileFor,
    tileId: (tile) => {
      const el = mediaIn(tile);
      const code = el && codeOf(el);
      return code ? `ig-${code}` : null;
    },
    describe,
    isVideo: (tile) => describe(tile).isVideo,
    previewUrls: (tile) => [describe(tile).videoUrl].filter(Boolean),
    openTarget: (tile) => tile.closest(POST_LINK) || tile.querySelector(POST_LINK),
    topicFromUrl,
    // Ads can be picked one at a time, but "Select all" leaves them out.
    skipInAll: (tile) => {
      const post = lookUp(mediaIn(tile));
      if (post && post.ad) return true;
      const article = tile.closest('article');
      return !!article && [...article.querySelectorAll('span')].some((s) => !s.children.length && /^(sponsored|ad)$/i.test(s.textContent.trim()));
    },
    // The sound a post uses, shown on it in select mode.
    soundOf: (tile) => (lookUp(mediaIn(tile)) || {}).sound || null,
    pageSound,
    pageId: () => null,
    boards: null,
  };
})();
