// Finds a song in Apple's public catalog: its length, a preview and where to buy it.
// Only used when Song Finder is on, on the Sounds page.
globalThis.PinpickSongs = (() => {
  const plain = (s) => String(s || '').replace(/['’‘´`]/g, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const words = (s) => plain(s).match(/[\p{L}\p{N}]+/gu) || [];
  const joined = (s) => words(s).join(' ');
  const bare = (s) => String(s || '').replace(/\s*[([（【].*$/u, '').replace(/\s+(?:feat|ft)\.?\s.*$/i, '').trim() || String(s || '');

  // Only a result with the same title and the same artist counts. A wrong song is worse than none.
  function best(results, { title, artist }) {
    const wanted = words(artist).filter((w) => w.length > 1 || /[^\x00-\x7f]/.test(w));
    let top = null;
    for (const r of results || []) {
      if (!r || !r.trackName || !r.trackViewUrl) continue;
      const exact = joined(r.trackName) === joined(title);
      if (!exact && joined(bare(r.trackName)) !== joined(bare(title))) continue;
      const theirs = new Set(words(r.artistName));
      const same = wanted.filter((w) => theirs.has(w)).length;
      if (wanted.length && same < Math.ceil(wanted.length / 2)) continue;
      const other = /\b(?:karaoke|tribute|cover|remix|sped|slowed|instrumental|live)\b/i;
      const score = (exact ? 4 : 0) + same - (other.test(`${r.trackName} ${r.artistName}`) && !other.test(title) ? 3 : 0);
      if (!top || score > top.score) top = { score, r };
    }
    return top && top.r;
  }

  const https = (u) => (/^https:\/\//.test(u || '') ? u : null);
  const art = (u) => {
    const ok = https(u);
    return ok ? ok.replace(/\/\d+x\d+bb\./i, '/600x600bb.') : null;
  };
  const tidy = (r) => ({
    title: r.trackName,
    artist: r.artistName || '',
    album: r.collectionName || '',
    ms: r.trackTimeMillis || 0,
    price: r.trackPrice > 0 ? r.trackPrice : null,
    currency: r.currency || null,
    url: https(r.trackViewUrl),
    preview: https(r.previewUrl),
    cover: art(r.artworkUrl100 || r.artworkUrl60),
  });

  function country() {
    try {
      return new Intl.Locale(navigator.language).maximize().region || 'US';
    } catch (_) {
      return 'US';
    }
  }

  // Apple allows about 20 searches a minute.
  let turn = Promise.resolve();
  let last = 0;
  function search(term, limit = 10) {
    const job = turn.then(async () => {
      await new Promise((r) => setTimeout(r, Math.max(0, last + 3100 - Date.now())));
      last = Date.now();
      const q = new URLSearchParams({ term, entity: 'song', limit: String(limit), country: country() });
      const res = await fetch(`https://itunes.apple.com/search?${q}`, { credentials: 'omit' });
      if (!res.ok) throw new Error(`Apple answered ${res.status}`);
      return (await res.json()).results || [];
    });
    turn = job.catch(() => {});
    return job;
  }

  async function find(song) {
    const terms = new Set([`${song.title} ${song.artist}`, `${bare(song.title)} ${song.artist}`].map((t) => t.trim()));
    for (const term of terms) {
      const hit = best(await search(term), song);
      if (hit) return tidy(hit);
    }
    return null;
  }

  // What Shazam says, typed or pasted: "Song – Artist" or "Song by Artist".
  function parse(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    const m = t.match(/^(.+?)\s+[–—-]\s+(.+)$/) || t.match(/^(.+)\s+by\s+(.+)$/i);
    return m ? { title: m[1], artist: m[2] } : { title: t, artist: '' };
  }

  return { best, find, search, tidy, parse };
})();
