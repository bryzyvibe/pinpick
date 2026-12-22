// X page probe: runs in the page's own JavaScript world (content scripts can't see it).
// X keeps the posts it has loaded in a data store on the page. This looks up the photos and videos
// Pinpick asks about, so nothing extra is requested from X.
//
// Protocol (DOM events, answered synchronously):
//   sites/x.js fires  'pinpick:x-ask'    with detail  '[{"key":"<media key>","post":"<post id>"}, …]'
//   this answers with 'pinpick:x-media'  with detail  '{"<media key>": {…}}'
(() => {
  if (window.__pinpickXProbe) return;
  window.__pinpickXProbe = 1;

  const keyOf = (url) => (String(url || '').match(/\/(?:media|img|tweet_video_thumb)\/([\w-]+)/) || [])[1] || '';

  // The store hangs off a React component somewhere above every post.
  let env = null;
  function findStore() {
    for (const el of document.querySelectorAll('[data-href*="/status/"]')) {
      const fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
      let fiber = fiberKey && el[fiberKey];
      for (let up = 0; fiber && up < 600; fiber = fiber.return, up++) {
        const props = fiber.memoizedProps;
        if (!props || typeof props !== 'object') continue;
        for (const k of Object.keys(props)) {
          try {
            const v = props[k];
            const e = v && (v.environment || v);
            if (e && typeof e.getStore === 'function') return e;
          } catch (_) {}
        }
      }
    }
    return null;
  }

  let index = new Map(); // media key -> [record, …] (the same video can be in several posts)
  let source = null;
  let indexedAt = 0;
  function reindex() {
    indexedAt = Date.now();
    env = findStore() || env;
    if (!env) return;
    source = env.getStore().getSource();
    index = new Map();
    for (const id of source.getRecordIDs()) {
      const r = source.get(id);
      if (!r || r.__typename !== 'ApiMediaEntity' || !r.type) continue;
      const key = keyOf(r.media_url_https);
      if (!key) continue;
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(r);
    }
  }

  const get = (ref) => (ref && ref.__ref ? source.get(ref.__ref) : null);
  // A record's id is "client:<post>:media_entities2:0", where <post> is "Tweet:<number>" in base64.
  const postIdOf = (r) => {
    try {
      return atob(r.__id.split(':')[1]).split(':')[1] || '';
    } catch (_) {
      return (String(r.expanded_url || '').match(/\/status\/(\d+)/) || [])[1] || '';
    }
  };

  function describe(r) {
    const post = source.get(r.__id.split(':')[1]) || {};
    const core = get(post.core);
    const user = core && get(get(core.user_results)?.result);
    const name = user && get(user.core);
    const text = get(post.details);
    const info = get(r.video_info);
    const mp4 = ((info && info.variants && info.variants.__refs) || [])
      .map((v) => source.get(v))
      .filter((v) => v && v.content_type === 'video/mp4' && /^https:\/\/video\.twimg\.com\//.test(v.url || ''))
      .map((v) => {
        const size = v.url.match(/\/(\d+)x(\d+)\//);
        return { url: v.url, bitrate: v.bitrate || 0, short: size ? Math.min(+size[1], +size[2]) : 0 };
      })
      .sort((a, b) => b.bitrate - a.bitrate);
    return {
      type: r.type, // photo | video | animated_gif
      image: r.media_url_https,
      mp4,
      post: postIdOf(r),
      handle: (name && name.screen_name) || (String(r.expanded_url || '').match(/x\.com\/(\w+)\/status/) || [])[1] || '',
      text: (text && text.full_text) || '',
      alt: r.ext_alt_text || '',
    };
  }

  document.addEventListener('pinpick:x-ask', (e) => {
    const out = {};
    try {
      const asked = JSON.parse(e.detail);
      // X loads more posts as you scroll: look again when something is missing, but not constantly.
      if (asked.some((a) => !index.has(a.key)) && Date.now() - indexedAt > 400) reindex();
      for (const { key, post } of asked) {
        const found = index.get(key);
        if (found) out[key] = describe(found.find((r) => postIdOf(r) === post) || found[0]);
      }
    } catch (_) {}
    document.dispatchEvent(new CustomEvent('pinpick:x-media', { detail: JSON.stringify(out) }));
  });
})();
