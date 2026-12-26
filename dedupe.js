// Shared duplicate-protection key engine for Pinpick.
// Used by the service worker (background.js), every site's content script (content.js),
// extension pages (options.js / sounds.js), and unit tests (tests/dedupe.cjs).
// Same photo, video, reel or song produces the same canonical key(s) regardless of which
// feed, search, board, profile or repin it was picked from.
globalThis.PinpickDedupe = (() => {
  'use strict';

  const STORAGE_KEY = 'pinpickSavedIndex';
  const MAX_KEYS = 10000;

  // Content hash inside Pinterest image and video URLs (shared across repins of the same media).
  function pinHashOf(url) {
    const s = String(url || '');
    if (!/pinimg\.com\//i.test(s)) return '';
    const m = s.match(/\/([0-9a-f]{16,})(?:[._][^/?#]*)?\.[a-z0-9]+(?:$|\?)/i);
    return m ? m[1].toLowerCase() : '';
  }

  function pinIdOf(item) {
    if (!item || typeof item !== 'object') return '';
    for (const v of [item.pinId, item.id]) {
      const s = String(v || '').trim();
      if (/^\d{6,}$/.test(s)) return s;
    }
    for (const u of [item.link, item.url, item.page]) {
      const m = String(u || '').match(/pinterest\.[^/]+\/pin\/(\d{6,})/i);
      if (m) return m[1];
    }
    return '';
  }

  // A post's code can itself end in "-12", just like a slide's id does ("ig-<code>-12"). So the code or
  // link decides where it's known, and the id is only split when there's nothing else to go on.
  function igKnownCode(item) {
    const code = String(item.code || '').trim();
    if (/^[A-Za-z0-9_-]{5,}$/.test(code)) return code;
    const parent = String(item.parentId || '').trim().match(/^ig-([A-Za-z0-9_-]{5,})$/);
    if (parent) return parent[1];
    for (const u of [item.link, item.url]) {
      const m = String(u || '').match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/i);
      if (m) return m[1];
    }
    return '';
  }

  // wholePost: the id is a post's, never a slide's.
  function igCodeOf(item, { wholePost = false } = {}) {
    if (!item || typeof item !== 'object') return '';
    const known = igKnownCode(item);
    if (known) return known;
    const m = String(item.id || '').trim().match(wholePost ? /^ig-([A-Za-z0-9_-]{5,})$/ : /^ig-([A-Za-z0-9_-]{5,}?)(?:-\d+)?$/);
    return m ? m[1] : '';
  }

  function igSlideOf(item) {
    if (!item || typeof item !== 'object') return 0;
    if (Array.isArray(item.part) && Number(item.part[0]) > 0) return Number(item.part[0]);
    const id = String(item.id || '').trim();
    const known = igKnownCode(item);
    if (known && !id.startsWith(`ig-${known}-`)) return 0;
    const m = (known ? id.slice(known.length + 3) : id).match(known ? /^-(\d+)$/ : /^ig-[A-Za-z0-9_-]{5,}?-(\d+)$/);
    return m ? Number(m[1]) : 0;
  }

  function xKeyOf(item) {
    if (!item || typeof item !== 'object') return '';
    const id = String(item.id || '').trim();
    const idMatch = id.match(/^x-([\w-]{6,})$/);
    if (idMatch) return idMatch[1];
    for (const u of [item.src, item.poster, item.thumb, item.url]) {
      const m = String(u || '').match(/pbs\.twimg\.com\/(?:media|(?:amplify|ext_tw)_video_thumb\/\d+\/img|tweet_video_thumb)\/([\w-]{6,})/i);
      if (m) return m[1];
    }
    return '';
  }

  function ytIdOf(item) {
    if (!item || typeof item !== 'object') return '';
    const direct = String(item.videoId || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(direct)) return direct;
    const id = String(item.id || '').trim();
    const idMatch = id.match(/^yt-([A-Za-z0-9_-]{11})$/);
    if (idMatch) return idMatch[1];
    for (const u of [item.link, item.url]) {
      const s = String(u || '').trim();
      if (!s) continue;
      let m = s.match(/[?&]v=([A-Za-z0-9_-]{11})(?:[&#]|$)/);
      if (m) return m[1];
      m = s.match(/(?:youtu\.be\/|youtube\.com\/(?:shorts|embed|live)\/)([A-Za-z0-9_-]{11})(?:[/?#]|$)/i);
      if (m) return m[1];
    }
    return '';
  }

  const DROP_PARAMS = /^(?:utm_[^=]+|igsh|igshid|si|feature|pp|s|t|fbclid|ref|source|index)$/i;
  function normalizeUrl(raw) {
    const s = String(raw || '').trim();
    if (!/^https?:\/\//i.test(s)) return '';
    try {
      const u = new URL(s);
      u.hash = '';
      u.hostname = u.hostname.toLowerCase().replace(/^m\./, '').replace(/^www\./, '');
      const keep = [];
      for (const [k, v] of u.searchParams.entries()) {
        if (!DROP_PARAMS.test(k)) keep.push([k, v]);
      }
      keep.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
      u.search = keep.length ? '?' + new URLSearchParams(keep).toString() : '';
      return u.toString().replace(/\/$/, '');
    } catch (_) {
      return '';
    }
  }

  function inferSite(item) {
    if (!item || typeof item !== 'object') return '';
    if (item.site) return String(item.site).toLowerCase();
    const id = String(item.id || '');
    if (id.startsWith('ig-')) return 'instagram';
    if (id.startsWith('x-')) return 'x';
    if (id.startsWith('yt-')) return 'youtube';
    if (/^\d{6,}$/.test(id) || /^h-[0-9a-f]{16,}$/i.test(id)) return 'pinterest';
    const link = String(item.link || item.url || '');
    if (/instagram\.com/i.test(link)) return 'instagram';
    if (/(?:x|twitter)\.com/i.test(link)) return 'x';
    if (/youtube\.com|youtu\.be/i.test(link)) return 'youtube';
    if (/pinterest\./i.test(link) || /pinimg\.com/i.test(String(item.src || ''))) return 'pinterest';
    return '';
  }

  // Canonical lookup keys for one pick, saved history entry, or download.
  function keysFor(item, opts = {}) {
    if (!item || typeof item !== 'object') return [];
    const keys = [];
    const add = (k) => {
      if (k && !keys.includes(k)) keys.push(k);
    };
    const site = inferSite(item);

    if (site === 'pinterest' || item.pinId || /^h-[0-9a-f]{16,}$/i.test(String(item.id || ''))) {
      const pid = pinIdOf(item);
      if (pid) add(`pin:${pid}`);
      const idHash = String(item.id || '').match(/^h-([0-9a-f]{16,})$/i);
      if (idHash) add(`pinh:${idHash[1].toLowerCase()}`);
      for (const u of [item.src, item.poster, item.thumb, item.videoUrl]) {
        const h = pinHashOf(u);
        if (h) add(`pinh:${h}`);
      }
    }

    if (site === 'instagram' || item.code || String(item.id || '').startsWith('ig-')) {
      if (item.soundUrl && item.sound && item.sound.id) {
        add(`igsound:${String(item.sound.id)}`);
      } else {
        const code = igCodeOf(item, opts);
        const slide = opts.wholePost ? 0 : igSlideOf(item);
        if (code) add(slide > 0 ? `ig:${code}#${slide}` : `ig:${code}`);
      }
    }

    if (site === 'x' || String(item.id || '').startsWith('x-')) {
      const xk = xKeyOf(item);
      if (xk) add(`x:${xk}`);
      const vm = String(item.videoUrl || '').match(/video\.twimg\.com\/.+?\/([\w-]{6,})\.mp4/i);
      if (vm) add(`xv:${vm[1]}`);
    }

    if (site === 'youtube' || item.videoId || String(item.id || '').startsWith('yt-')) {
      const vid = ytIdOf(item);
      if (vid) {
        const rawFmt = opts.ytFormat || item.ytFormat || (item.kind === 'mp3' || item.kind === 'audioMp3' ? 'mp3' : 'mp4');
        const fmt = String(rawFmt).toLowerCase() === 'mp3' ? 'mp3' : 'mp4';
        add(`yt:${vid}:${fmt}`);
      }
    }

    // Fallback normalized link only when no platform-specific key was found
    // (avoids colliding 4 distinct photos that share one X post link).
    if (!keys.length) {
      const norm = normalizeUrl(item.link || item.url);
      if (norm) add(`url:${norm}`);
    }
    return keys;
  }

  function compactRecord(info = {}, { stripDownloadId = false } = {}) {
    const rec = {
      file: String(info.file || '').trim().slice(0, 160),
      folder: String(info.folder || '').trim().slice(0, 160),
      at: Number(info.at) || Date.now(),
      site: String(info.site || '').trim(),
      kind: String(info.kind || '').trim(),
    };
    if (!stripDownloadId && info.downloadId != null && Number.isFinite(Number(info.downloadId))) {
      rec.downloadId = Number(info.downloadId);
    }
    if (info.missing === true) rec.missing = true;
    return rec;
  }

  function find(index, item, opts = {}) {
    if (!index || typeof index !== 'object') return null;
    for (const k of keysFor(item, opts)) {
      if (index[k]) return index[k];
    }
    return null;
  }

  function recordInto(out, item, info = {}, opts = {}) {
    const keys = keysFor(item, opts);
    if (!keys.length) return out;
    const rec = compactRecord({
      site: inferSite(item),
      kind: item.kind || (item.isVideo ? 'video' : 'image'),
      ...info,
    });
    for (const k of keys) out[k] = rec;
    return out;
  }

  function record(index, item, info = {}, opts = {}) {
    const out = index && typeof index === 'object' ? { ...index } : {};
    return recordInto(out, item, info, opts);
  }

  function stripDownloadIds(index) {
    if (!index || typeof index !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(index)) {
      if (!v || typeof v !== 'object') continue;
      out[k] = compactRecord(v, { stripDownloadId: true });
    }
    return out;
  }

  function merge(base, incoming, { stripIncomingDownloadIds = false } = {}) {
    const out = { ...(base && typeof base === 'object' ? base : {}) };
    if (!incoming || typeof incoming !== 'object') return out;
    for (const [k, v] of Object.entries(incoming)) {
      if (!v || typeof v !== 'object') continue;
      const old = out[k];
      if (!old || (Number(v.at) || 0) >= (Number(old.at) || 0)) {
        out[k] = compactRecord(v, { stripDownloadId: stripIncomingDownloadIds });
      }
    }
    return prune(out);
  }

  function prune(index, maxKeys = MAX_KEYS) {
    if (!index || typeof index !== 'object') return {};
    const entries = Object.entries(index);
    if (entries.length <= maxKeys) return index;
    entries.sort((a, b) => (Number(b[1] && b[1].at) || 0) - (Number(a[1] && a[1].at) || 0));
    return Object.fromEntries(entries.slice(0, maxKeys));
  }

  // Distinct saved references count (collapses e.g. pin:<id> + pinh:<hash> pointing to the same save).
  function countUnique(index) {
    if (!index || typeof index !== 'object') return 0;
    const seen = new Set();
    for (const [k, rec] of Object.entries(index)) {
      if (!rec || typeof rec !== 'object') continue;
      const sig = rec.file || rec.folder ? `${rec.site || ''}|${rec.folder || ''}|${rec.file || ''}|${rec.at || 0}` : k;
      seen.add(sig);
    }
    return seen.size;
  }

  function shortFolder(folder) {
    const parts = String(folder || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean);
    if (!parts.length) return '';
    if (parts.length >= 2 && /^(?:downloads|pinterest pins|x posts|instagram|youtube)$/i.test(parts[0])) {
      return parts.slice(1).join(' / ');
    }
    return parts.slice(-2).join(' / ');
  }

  function whereLabel(rec) {
    if (!rec || typeof rec !== 'object') return 'your Pinpick folder';
    const folder = shortFolder(rec.folder);
    const file = String(rec.file || '').trim();
    if (folder && file) return `${folder} · ${file}`;
    return folder || file || 'your Pinpick folder';
  }

  // ---- Backfill extractors (seed index from existing history, sounds, and Chrome downloads) ----

  function fromHistory(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const keys = keysFor(entry, { ytFormat: entry.kind === 'mp3' ? 'mp3' : 'mp4' });
    if (!keys.length) return null;
    return {
      keys,
      record: compactRecord({
        file: entry.file || entry.title || '',
        folder: entry.folder || '',
        at: entry.at || Date.now(),
        site: entry.site || inferSite(entry),
        kind: entry.kind || 'image',
        downloadId: entry.downloadId,
      }),
    };
  }

  function fromSound(s) {
    if (!s || typeof s !== 'object') return [];
    const out = [];
    for (const f of Array.isArray(s.from) ? s.from : []) {
      if (!f || !f.link) continue;
      const keys = keysFor({ site: 'instagram', link: f.link });
      if (keys.length) {
        out.push({
          keys,
          record: compactRecord({
            file: f.file || '',
            folder: f.folder ? `Instagram/${f.folder}` : 'Instagram',
            at: f.at || s.savedAt || Date.now(),
            site: 'instagram',
            kind: 'video',
          }),
        });
      }
    }
    if (s.savedMp3 && s.savedMp3.videoId) {
      const keys = keysFor({ site: 'youtube', videoId: s.savedMp3.videoId }, { ytFormat: 'mp3' });
      if (keys.length) {
        out.push({
          keys,
          record: compactRecord({
            file: s.savedMp3.file || '',
            folder: s.savedMp3.folder || 'YouTube/Songs',
            at: s.savedMp3.at || s.savedAt || Date.now(),
            site: 'youtube',
            kind: 'mp3',
            downloadId: s.savedMp3.downloadId,
          }),
        });
      }
    }
    return out;
  }

  function fromDownload(d) {
    if (!d || d.state !== 'complete' || !d.filename) return null;
    const url = String(d.finalUrl || d.url || '');
    const keys = [];
    let site = '';
    const ph = pinHashOf(url);
    if (ph) {
      keys.push(`pinh:${ph}`);
      site = 'pinterest';
    }
    const xm = url.match(/pbs\.twimg\.com\/(?:media|(?:amplify|ext_tw)_video_thumb\/\d+\/img|tweet_video_thumb)\/([\w-]{6,})/i);
    if (xm) {
      keys.push(`x:${xm[1]}`);
      site = 'x';
    }
    if (!keys.length) return null;
    const cleanPath = String(d.filename).replace(/\\/g, '/');
    const parts = cleanPath.split('/').filter(Boolean);
    const file = parts.pop() || '';
    const folder = parts.slice(-2).join('/');
    const at = Date.parse(d.endTime || d.startTime || '') || Date.now();
    const kind = /\.mp4$/i.test(file) ? 'video' : /\.gif$/i.test(file) ? 'gif' : /\.mp3$/i.test(file) ? 'mp3' : 'image';
    return {
      keys,
      record: compactRecord({ file, folder, at, site, kind, downloadId: d.id }),
    };
  }

  return {
    STORAGE_KEY,
    MAX_KEYS,
    pinHashOf,
    pinIdOf,
    igCodeOf,
    igSlideOf,
    xKeyOf,
    ytIdOf,
    normalizeUrl,
    keysFor,
    find,
    recordInto,
    record,
    stripDownloadIds,
    merge,
    prune,
    countUnique,
    shortFolder,
    whereLabel,
    fromHistory,
    fromSound,
    fromDownload,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.PinpickDedupe;
