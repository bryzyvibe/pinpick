// Reads one Instagram post: its photos and videos, who posted it, and the sound it uses.
// Used by sites/instagram.js for posts loaded in the tab, and by background.js for a post's public page.
globalThis.PinpickInstagram = (() => {
  // The largest version. Instagram lists it first, and doesn't always say how big each one is.
  const largest = (list) => [...(list || [])].filter((v) => v && /^https:/.test(v.url || '')).sort((a, b) => (b.width || 0) - (a.width || 0))[0];

  function soundOf(post) {
    const clips = post.clips_metadata || {};
    const music = clips.music_info || (post.music_metadata || {}).music_info || {};
    const song = music.music_asset_info;
    const own = clips.original_sound_info || (post.music_metadata || {}).original_sound_info;
    const make = (kind, id, title, artist, trending) =>
      /^\d+$/.test(String(id || '')) ? { id: String(id), kind, title: title || '', artist: artist || '', trending: trending === true, url: `https://www.instagram.com/reels/audio/${id}/` } : null;
    if (song) return make('song', song.audio_cluster_id, song.title, song.display_artist, (music.music_consumption_info || {}).is_trending_in_clips);
    if (own) return make('original', own.audio_asset_id, own.original_audio_title || 'Original audio', (own.ig_artist || {}).username, (own.consumption_info || {}).is_trending_in_clips);
    return null;
  }

  function slideOf(m) {
    const image = largest((m.image_versions2 || {}).candidates);
    const video = largest(m.video_versions);
    const isVideo = !!video || Number(m.media_type) === 2;
    return { src: (image && image.url) || m.display_uri || null, videoUrl: (video && video.url) || null, isVideo, full: isVideo ? !!video : !!image, alt: m.accessibility_caption || '' };
  }

  function read(post) {
    const many = Array.isArray(post.carousel_media) && post.carousel_media.length ? post.carousel_media : null;
    const slides = (many || [post]).map(slideOf);
    const isCarousel = Number(post.media_type) === 8 || post.carousel_media_count > 0;
    return {
      code: post.code || '',
      handle: (post.user || post.owner || {}).username || '',
      text: (post.caption && post.caption.text) || '',
      slides,
      // false when the page only loaded a cover, as Explore and some grids do
      complete: slides.every((s) => s.full) && (!!many || !isCarousel),
      sound: soundOf(post),
    };
  }

  // The post in a page's HTML. Pages mention a post several times, mostly in short form.
  function fromHtml(html, code) {
    let best = null;
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 60) return;
      if (o.code === code) {
        const post = read(o);
        if (!best || (post.complete && !best.complete) || (post.complete === best.complete && post.sound && !best.sound)) best = post;
      }
      for (const k in o) walk(o[k], depth + 1);
    };
    for (const [, json] of String(html).matchAll(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
      if (!json.includes(`"${code}"`)) continue;
      try {
        walk(JSON.parse(json), 0);
      } catch (_) {}
    }
    return best;
  }

  return { read, fromHtml };
})();
