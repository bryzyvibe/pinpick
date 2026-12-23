// Instagram page probe: runs in the page's own JavaScript world (content scripts can't see it).
// Instagram keeps the posts it has loaded in a data store on the page. Given a photo or video on
// screen, this finds the post it belongs to, so nothing extra is requested from Instagram.
//
// Protocol (DOM events, answered synchronously):
//   sites/instagram.js fires 'pinpick:ig-ask'  on the photo or video itself
//   this answers with        'pinpick:ig-post' on the document, with detail '{…post}' or '{"none":"comment"}'
//   and 'pinpick:ig-ask-sound' gets 'pinpick:ig-sound', on a sound's own page
(() => {
  if (window.__pinpickIgProbe) return;
  window.__pinpickIgProbe = 1;

  // The parts of a post Pinpick reads. Everything else stays in the page.
  const PARTS = new Set(['user', 'owner', 'caption', 'carousel_media', 'image_versions2', 'candidates', 'video_versions', 'clips_metadata',
    'music_metadata', 'music_info', 'music_asset_info', 'music_consumption_info', 'original_sound_info', 'ig_artist', 'consumption_info']);
  const FACTS = new Set(['code', 'media_type', 'carousel_media_count', 'display_uri', 'accessibility_caption', 'username', 'text', 'url', 'width',
    'height', 'title', 'display_artist', 'audio_cluster_id', 'audio_asset_id', 'original_audio_title', 'is_trending_in_clips', 'ad_id']);

  let store = null;
  const source = () => store && store.getSource();
  function unfold(record, depth = 0) {
    if (!record || depth > 7) return null;
    const src = source();
    const out = {};
    for (const [key, v] of Object.entries(record)) {
      if (FACTS.has(key)) out[key] = v;
      else if (PARTS.has(key) && v && typeof v === 'object') {
        if (v.__refs) out[key] = v.__refs.map((id) => unfold(src.get(id), depth + 1)).filter(Boolean);
        else if (v.__ref) out[key] = unfold(src.get(v.__ref), depth + 1);
        else if (Array.isArray(v)) out[key] = v.map((x) => unfold(x, depth + 1)).filter(Boolean);
        else out[key] = unfold(v, depth + 1);
      }
    }
    return out;
  }

  // Go up from an element through the page's components: the first post on the way is its own.
  // Inside a carousel that's the slide, so take the post that holds the slide.
  function climb(el) {
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
    const ids = [];
    let up = 0;
    for (let f = key && el[key]; f && up < 500; f = f.return, up++) {
      const props = f.memoizedProps;
      if (!props || typeof props !== 'object') continue;
      for (const k of Object.keys(props)) {
        let v;
        try {
          v = props[k];
          if (!v || typeof v !== 'object') continue;
          if (typeof v.__id === 'string' && up < 160) ids.push(v.__id);
          const env = v.environment || v;
          if (typeof env.getStore === 'function') store = env.getStore();
        } catch (_) {}
      }
    }
    return ids;
  }

  function postFor(el) {
    // Reels are drawn through a portal, so the video itself hangs elsewhere: ask the boxes around it too.
    let box = el;
    for (let i = 0; box && box !== document.body && i < 24; box = box.parentElement, i++) {
      const ids = climb(box);
      const src = source();
      if (!src) continue;
      let first = null;
      for (const id of ids) {
        const r = src.get(id);
        if (!r) continue;
        if (/Comment$/.test(r.__typename || '') && !first) return { none: 'comment' };
        if (!r.code) continue;
        if (!first) first = r;
        const slides = r.carousel_media && r.carousel_media.__refs;
        if (r === first ? !!slides : slides && slides.includes(first.__id)) return unfold(r);
      }
      if (first) return unfold(first);
    }
    return null;
  }

  // On a sound's own page (/reels/audio/…): the sound its player has. Creators' original sounds play in
  // full there, and Instagram says which may be downloaded. Songs only get a 30-second preview on the
  // web, so for those Pinpick passes on the name and no file.
  function pageSound() {
    const player = document.querySelector('audio');
    const key = player && Object.keys(player).find((k) => k.startsWith('__reactFiber'));
    for (let f = key && player[key], up = 0; f && up < 60; f = f.return, up++) {
      const meta = f.memoizedProps && f.memoizedProps.metadata;
      if (!meta || typeof meta !== 'object') continue;
      const own = !meta.music_info && meta.original_sound_info;
      if (!own) return meta.music_info ? { song: true } : null;
      const free = own.is_original_audio_download_eligible === true && !own.is_reuse_disabled && !own.should_mute_audio;
      return {
        id: own.audio_asset_id,
        title: own.original_audio_title,
        artist: (own.ig_artist || {}).username,
        trending: (own.consumption_info || {}).is_trending_in_clips === true,
        ms: own.duration_in_ms,
        file: free ? own.progressive_download_url : null,
      };
    }
    return null;
  }
  document.addEventListener('pinpick:ig-ask-sound', () => {
    let sound = null;
    try {
      sound = pageSound();
    } catch (_) {}
    document.dispatchEvent(new CustomEvent('pinpick:ig-sound', { detail: JSON.stringify(sound) }));
  });

  document.addEventListener('pinpick:ig-ask', (e) => {
    let post = null;
    try {
      post = postFor(e.target);
    } catch (_) {}
    document.dispatchEvent(new CustomEvent('pinpick:ig-post', { detail: JSON.stringify(post) }));
  });
})();
