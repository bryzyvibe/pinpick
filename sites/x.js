// X for Pinpick: how to find photos, videos and GIFs in posts, and what to know about each one.
// Same shape as sites/pinterest.js. A pick is one photo or video, not a whole post.
(() => {
  'use strict';
  const MEDIA_SELECTOR =
    'img[src*="pbs.twimg.com/media/"], img[src*="_video_thumb/"], video[poster*="pbs.twimg.com"]:not(.pinpick-preview)';

  // Every photo and video has a key in its address: /media/<key>, /amplify_video_thumb/<id>/img/<key>.
  // A video and its still share one.
  const keyOf = (el) => {
    const url = el.tagName === 'VIDEO' ? el.getAttribute('poster') : el.src;
    return (String(url || '').match(/\/(?:media|img|tweet_video_thumb)\/([\w-]+)/) || [])[1] || '';
  };
  const mediaIn = (tile) => (tile.matches(MEDIA_SELECTOR) ? tile : tile.querySelector(MEDIA_SELECTOR));
  const isVideoEl = (el) => !!el && (el.tagName === 'VIDEO' || /_video_thumb\//.test(el.src));

  // The box around one photo or video: go up while the box stays the size of the picture.
  function tileFor(el) {
    if (!keyOf(el)) return null;
    const { width, height } = el.getBoundingClientRect();
    if (width < 50 || height < 50) return null;
    let tile = null;
    for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
      const r = box.getBoundingClientRect();
      if (r.width > width + 6 || r.height > height + 6 || box.hasAttribute('data-href')) break;
      tile = box;
    }
    return tile;
  }

  // The post a photo or video is in: { handle, id }.
  function postOf(tile) {
    const link = tile.closest('a[href*="/status/"]') || tile.querySelector('a[href*="/status/"]');
    const href = (link && link.getAttribute('href')) || tile.closest('[data-href*="/status/"]')?.getAttribute('data-href') || location.pathname;
    const m = href.match(/\/(\w+)\/status\/(\d+)/);
    return m ? { handle: m[1], id: m[2] } : { handle: '', id: '' };
  }

  // What X's page already knows about it, from sites/x-page.js. null when it can't say.
  function lookUp(tile) {
    const el = mediaIn(tile);
    const key = el && keyOf(el);
    if (!key) return null;
    let found = null;
    const onAnswer = (e) => {
      try {
        found = JSON.parse(e.detail)[key] || null;
      } catch (_) {}
    };
    document.addEventListener('pinpick:x-media', onAnswer, { once: true });
    document.dispatchEvent(new CustomEvent('pinpick:x-ask', { detail: JSON.stringify([{ key, post: postOf(tile).id }]) }));
    document.removeEventListener('pinpick:x-media', onAnswer);
    return found;
  }

  // The full-size photo, in the format it was uploaded in.
  function original(image, el) {
    const m = String(image || (el && (el.tagName === 'VIDEO' ? el.getAttribute('poster') : el.src)) || '').match(
      /^(https:\/\/pbs\.twimg\.com\/[^?.]+)(?:\.(\w+))?/
    );
    return m ? `${m[1]}?format=${m[2] || 'jpg'}&name=orig` : null;
  }

  // "@handle – first words of the post", without links.
  function titleOf(handle, text, alt) {
    const plain = (s) => String(s || '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
    return [handle && `@${handle}`, (plain(text) || plain(alt)).slice(0, 100)].filter(Boolean).join(' – ');
  }

  function describe(tile, media) {
    const el = media || mediaIn(tile);
    const x = lookUp(tile);
    const post = postOf(tile);
    const handle = (x && x.handle) || post.handle;
    const id = (x && x.post) || post.id;
    const alt = (el && el.tagName === 'IMG' && el.alt) || '';
    return {
      src: original(x && x.image, el),
      poster: null,
      videoUrl: (x && x.mp4[0] && x.mp4[0].url) || null,
      isVideo: x ? x.type !== 'photo' : isVideoEl(el),
      isGif: !!x && x.type === 'animated_gif',
      alt: (x && x.alt) || alt,
      title: titleOf(handle, x && x.text, (x && x.alt) || alt),
      link: handle && id ? `https://x.com/${handle}/status/${id}` : null,
    };
  }

  function topicFromUrl(href) {
    const url = new URL(href);
    const q = url.searchParams.get('q');
    if (q && q.trim()) return q.trim();
    const [first, second, third] = url.pathname.split('/').filter(Boolean);
    if (!first || first === 'home') return 'Home feed';
    if (first === 'i') return { bookmarks: 'Bookmarks', lists: 'List', communities: 'Community' }[second] || null;
    if (second === 'status' && third) return null; // a post: keep the search or profile you came from
    if (['explore', 'search', 'notifications', 'messages', 'settings', 'compose', 'jobs', 'login'].includes(first)) return null;
    return /^\w{1,15}$/.test(first) ? `@${first}` : null;
  }

  globalThis.PinpickSite = {
    id: 'x',
    name: 'X',
    item: 'post',
    items: 'photos and videos',
    mediaSelector: MEDIA_SELECTOR,
    isMedia: (el) => !!keyOf(el),
    tileFor,
    tileId: (tile) => {
      const el = mediaIn(tile);
      const key = el && keyOf(el);
      return key ? `x-${key}` : null;
    },
    describe,
    isVideo: (tile) => {
      if (isVideoEl(mediaIn(tile)) || tile.querySelector('video:not(.pinpick-preview)')) return true;
      const x = lookUp(tile); // a video with its own cover picture looks like a photo
      return !!x && x.type !== 'photo';
    },
    // Around 480 pixels is plenty for a small tile and starts fast.
    previewUrls: (tile) => {
      const mp4 = (lookUp(tile) || { mp4: [] }).mp4;
      const small = [...mp4].sort((a, b) => Math.abs(a.short - 480) - Math.abs(b.short - 480))[0];
      return small ? [small.url] : [];
    },
    openTarget: (tile) => tile.closest('a[href*="/status/"]') || tile.querySelector('a[href*="/status/"]') || tile.closest('[data-href*="/status/"]'),
    topicFromUrl,
    // Ads can be picked one at a time, but "Select all" leaves them out.
    skipInAll: (tile) => {
      const post = tile.closest('[role="article"][aria-labelledby]');
      return !!post && post.getAttribute('aria-labelledby').split(' ').some((id) => id.endsWith('-promoted') && document.getElementById(id));
    },
    pageId: () => null, // on a post's own page, select mode covers its photos and videos
    boards: null,
  };
})();
