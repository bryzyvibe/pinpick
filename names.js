// Pinpick file names: what to call a pick, and which number it gets.
// Pinterest and X need different rules. Pins have a title, or a description Pinterest wrote by
// computer ("This may contain an image of…"); X posts have sentences somebody typed.
const PinpickNames = (() => {
  const MAX = 60; // short enough for Finder to show whole
  const SITE_NAMES = 'instagram|pinterest|behance|dribbble|twitter|x|youtube|tiktok|tumblr|etsy|freepik|facebook|linkedin';
  // Words a name shouldn't stop on after being cut short: "…designed to look like a".
  const DANGLING = /[\s,;:–—-]+(?:an?|the|and|or|&|of|with|without|in|on|at|for|to|from|by|as|is|are|was|be|that|which|this|its|it's|it’s|his|her|their|your|my|our|like|into|over|than|but|so|when|who|we|i)$/i;

  const tidy = (s) =>
    String(s || '')
      .replace(/[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '') // invisible, and Chrome refuses file names with them
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
      .replace(/(?![©®™])[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F]/gu, ' ')
      .replace(/\s*[|:]\s+|\s+[|:]\s*/g, ' – ')
      .replace(/[\\/:*?"<>|~\x00-\x1f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const ends = (s) => s.replace(/^[\s.,;:!–—•·_-]+|[\s.,;:–—•·_-]+$/g, '');
  const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');

  // Cut at a word, then drop words left hanging. `cut`: the site already cut it short.
  function shorten(s, max = MAX, cut = false) {
    let t = ends(s);
    if (t.length > max) {
      t = t.slice(0, max + 1).replace(/\s+\S*$/, '').slice(0, max);
      cut = true;
    }
    t = t.replace(/[\s,;:–—-]+(?:an?|the|and|or|&|of|with)$/i, '');
    if (cut) for (let prev = null; prev !== t; ) t = (prev = t).replace(DANGLING, '');
    return ends(t).replace(/[\uD800-\uDBFF]$/, '');
  }

  // ---- Pinterest ----
  const LEAD_INS = [
    /^(?:this|there)\s+(?:(?:may|might|could|also)\s+)*(?:contains?|is|are|shows?)\s*[:–]?\s*/i,
    /^(?:an?|the)\s+/i,
    /^(?:(?:blurry|close[- ]?up|black and white)\s+)?(?:image|photo|photograph|picture|screen ?shot|screenshote?|view)\s+(?:of|showing|with|shows|displaying)\s+/i,
  ];
  const isGeneric = (s) =>
    s.replace(/[^\p{L}\p{N}]/gu, '').length < 2 ||
    /^\d+$/.test(s) ||
    new RegExp(`^(?:pin|pins|image|photo|video|picture|untitled|download|unknown|no title|${SITE_NAMES})(?: ?\\(?\\d+\\)?)?$`, 'i').test(s);

  function pinTitle(raw) {
    const cut = String(raw || '').trim().length >= 95; // Pinpick reads at most 100 letters
    let t = tidy(raw).replace(/(?:^|\s)#[\p{L}\p{N}_]+/gu, ' ').replace(/\s+/g, ' ').trim();
    // "Cover Design • Instagram", "Poster – Behance"
    t = t.replace(new RegExp(`\\s+(?:on|[•·–—-])\\s*(?:${SITE_NAMES})$`, 'i'), '');
    for (let prev = null; prev !== t; ) {
      prev = t;
      for (const re of LEAD_INS) t = t.replace(re, '');
    }
    t = t
      .replace(/\b(dashboard|web ?page|website|app|phone|iphone|computer)(?: screen)? (?:that )?(?:is |are )?(?:showing|displaying|shows|displays)(?: that)?\b/gi, '$1 with')
      .replace(/\bwith (?:many )?(?:different )?things in\b/gi, 'in')
      .replace(/\b(?:many |several )?different (?:types|kinds|sorts) of\s+/gi, '')
      .replace(/\bthat (?:is|are) designed to look like\b.*$/i, '');
    t = ends(t);
    return isGeneric(t) ? '' : capital(shorten(t, MAX, cut));
  }

  // ---- X and Instagram ----
  // The first thing the post says: skip replies' @names and warm-up words, stop at the first full
  // line or sentence that says something.
  function postTitle(raw) {
    const lines = String(raw || '')
      .split(/\n+/)
      .map((l) => ends(tidy(l).replace(/^(?:@\w+\s+)+(?=\S)/, (m) => (m.trim().split(/\s+/).length > 1 ? '' : m))))
      .filter((l) => /[\p{L}\p{N}]/u.test(l));
    let t = '';
    for (const l of lines) {
      t = t ? `${t} – ${l}` : l;
      if (t.length >= 18) break;
    }
    t = t.replace(/^(?:ok|okay|so|well|wow|omg|hey|gm|btw|and|also)\b[\s,.!–-]+(?=\S)/i, '');
    const sentence = t.match(/^(.{18,}?)[.!?…]+\s+\S/);
    if (sentence) t = sentence[1];
    return capital(shorten(t));
  }

  // Instagram describes pictures itself: "Photo by NASA on December 07, 2026. May be an image of text."
  function altTitle(raw) {
    const s = String(raw || '').replace(/^(?:photo|video|reel)s? (?:shared )?by [\s\S]*? on \w+ \d+, \d{4}[^.]*\.?\s*/i, '').replace(/^may be (?:an? )?(?:[\w-]+ ){0,3}?(?:image|photo|graphic|illustration|cartoon|meme|poster|screenshot|drawing) of\s*/i, '');
    return pinTitle(s);
  }

  // The name without its number, or '' when there's nothing to go on.
  function nameFor(item) {
    if (item.site === 'youtube') return pinTitle(item.title) || pinTitle(item.alt) || (item.videoId ? `Video ${item.videoId}` : 'Video');
    if (item.site === 'x' || item.site === 'instagram') {
      const old = String(item.title || '').match(/^(@[\w.]+)(?: – ([\s\S]*))?$/) || [];
      const handle = item.handle ? `@${item.handle}` : old[1] || '';
      const words = postTitle(item.text != null ? item.text : old[2]) || altTitle(item.alt) || (item.isGif ? 'GIF' : item.isVideo ? 'Video' : 'Photo');
      const part = item.part ? ` (${item.part[0]} of ${item.part[1]})` : ''; // one of a carousel
      return `${handle ? `${handle} – ` : ''}${words}${part}`;
    }
    return pinTitle(item.title) || pinTitle(item.alt);
  }

  // The highest number in a list of file names: "07 Neon logo.jpg" and "07_123.jpg" are both 7.
  const numberOf = (name) => Number((String(name).match(/^(\d{1,4})[ _]/) || [0, 0])[1]);
  const highest = (names) => names.reduce((top, n) => Math.max(top, numberOf(n)), 0);

  return { nameFor, pinTitle, postTitle, numberOf, highest };
})();
