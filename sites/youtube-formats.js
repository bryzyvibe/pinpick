// YouTube for Pinpick: the video's formats, best quality first, and the sound on its own.
// Used by background.js when a YouTube pick is saved, and by the MP3 encoder in offscreen.js.
//
// YouTube's web pages now use SABR / ciphered streams. Pinpick asks YouTube's player service as
// non-web clients (without browser cookies, which those clients reject with HTTP 400):
//   1. VISIONOS     — MP4 picture up to 4K + M4A sound, no PO token required.
//   2. IOS_PRODUCER — H.264 MP4 up to 1080p + M4A sound; also works on Made-for-kids videos.
//   3. ANDROID_VR   — last-resort fallback (includes progressive MP4 when available).
// Picture and sound are saved as one MP4 by mux.js, or the sound is encoded to MP3.
globalThis.PinpickYouTube = (() => {
  const API = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
  const CLIENTS = [
    {
      name: 'VISIONOS',
      id: '101',
      credentials: 'omit',
      client: {
        clientName: 'VISIONOS',
        clientVersion: '1.02',
        deviceMake: 'Apple',
        deviceModel: 'RealityDevice17,1',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
        osName: 'visionOS',
        osVersion: '26.5.23O471',
        hl: 'en',
        gl: 'US',
      },
    },
    {
      name: 'IOS_PRODUCER',
      id: '92',
      credentials: 'omit',
      client: {
        clientName: 'IOS_PRODUCER',
        clientVersion: '0.147.945',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        userAgent: 'com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
        osName: 'iPhone',
        osVersion: '18.3.2.22D82',
        hl: 'en',
        gl: 'US',
      },
    },
    {
      name: 'ANDROID_VR',
      id: '28',
      credentials: 'omit',
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.62.27',
        androidSdkVersion: 32,
        osName: 'Android',
        osVersion: '12L',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        hl: 'en',
        gl: 'US',
      },
    },
  ];

  // A video's 11-character id, from an address (watch, shorts, live, embed, youtu.be) or an item.
  function videoIdOf(x) {
    const inputs = typeof x === 'string' ? [x] : [x && x.videoId, x && x.link, x && x.page];
    for (const input of inputs) {
      if (!input) continue;
      const s = String(input);
      if (/^[\w-]{11}$/.test(s)) return s;
      const m = s.match(/[?&]v=([\w-]{11})/) || s.match(/youtu\.be\/([\w-]{11})/) || s.match(/\/(?:shorts|live|embed)\/([\w-]{11})/);
      if (m) return m[1];
    }
    return '';
  }

  const cache = new Map(); // id -> { at, client, promise }
  const CACHE_MS = 4 * 60 * 1000;
  const refused = new Map(); // clientName -> timestamp of last stream 403
  const REFUSED_MS = 5 * 60 * 1000;
  let transport = null; // (videoId, body, context) -> Promise<player answer>, set by background.js
  let searchTransport = null; // (body, context) -> Promise<search answer>, set by background.js
  function setTransport(fn) {
    transport = fn;
  }
  function setSearchTransport(fn) {
    searchTransport = fn;
  }
  function markRefused(name) {
    if (name) refused.set(String(name), Date.now());
  }
  function recentlyRefused(name) {
    const at = refused.get(String(name));
    if (!at) return false;
    if (Date.now() - at < REFUSED_MS) return true;
    refused.delete(String(name));
    return false;
  }
  function clientOf(info) {
    return (info && info._client) || '';
  }
  function tagClient(data, name) {
    if (data && typeof data === 'object') {
      Object.defineProperty(data, '_client', { value: name, enumerable: false, configurable: true });
    }
    return data;
  }
  function orderedClients(skip, prefer) {
    const list = CLIENTS.filter((spec) => !skip.has(spec.name));
    const score = (spec, idx) => {
      let s = idx;
      if (prefer && spec.name === prefer) s -= 10;
      if (recentlyRefused(spec.name)) s += 20;
      return s;
    };
    return list
      .map((spec, idx) => ({ spec, s: score(spec, idx) }))
      .sort((a, b) => a.s - b.s)
      .map((x) => x.spec);
  }
  function player(id, context = {}) {
    const key = String(id || '');
    if (!/^[\w-]{11}$/.test(key)) return Promise.reject(new Error('Not a YouTube video'));
    const skip = new Set((context && context.skipClients) || []);
    const had = cache.get(key);
    if (had && Date.now() - had.at < CACHE_MS && (!skip.size || (had.client && !skip.has(had.client)))) {
      return had.promise;
    }
    const entry = { at: Date.now(), client: '', promise: null };
    entry.promise = fetchAcrossClients(key, context, skip)
      .then(({ data, client }) => {
        entry.client = client;
        return tagClient(data, client);
      })
      .catch((err) => {
        if (cache.get(key) === entry) cache.delete(key);
        throw err;
      });
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > 80) cache.delete(cache.keys().next().value);
    return entry.promise;
  }

  function requestBody(videoId, spec = CLIENTS[0]) {
    return JSON.stringify({
      context: { client: spec.client },
      videoId,
      contentCheckOk: true,
      racyCheckOk: true,
    });
  }

  function clientHeaders(spec) {
    return {
      'x-youtube-client-name': spec.id,
      'x-youtube-client-version': spec.client.clientVersion,
    };
  }

  async function fetchAcrossClients(videoId, context, skip) {
    const candidates = orderedClients(skip, context && context.prefer);
    if (!candidates.length) throw new Error('No YouTube client could download this video');
    let firstErr = null;
    const isGeneric = (err) => /YouTube answered HTTP|Could not reach YouTube|took too long|could not read|no downloadable formats/i.test(String((err && err.message) || err));
    for (const spec of candidates) {
      try {
        const data = await fetchPlayer(videoId, spec, context);
        checkPlayable(data);
        return { data, client: spec.name };
      } catch (err) {
        if (err && err.fatal) throw err;
        if (!firstErr || (isGeneric(firstErr) && !isGeneric(err))) firstErr = err;
      }
    }
    throw firstErr || new Error('YouTube will not play this video');
  }

  async function fetchPlayer(videoId, spec, context) {
    const body = requestBody(videoId, spec);
    const headers = clientHeaders(spec);
    const credentials = spec.credentials || 'omit';
    // From the extension, a direct request carries an extension Origin that YouTube refuses (403).
    // background.js routes it through a YouTube tab, which asks YouTube same-origin.
    if (transport) return transport(videoId, body, { ...(context || {}), client: spec.name, headers, credentials });
    let res;
    try {
      res = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        credentials,
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
        body,
      });
    } catch (err) {
      throw new Error(/timeout|abort/i.test(String((err && err.name) || err)) ? 'YouTube took too long to answer' : 'Could not reach YouTube');
    }
    if (!res.ok) throw new Error(`YouTube answered HTTP ${res.status}`);
    try {
      return await res.json();
    } catch (_) {
      throw new Error('YouTube sent an answer Pinpick could not read');
    }
  }

  function fatalError(message) {
    return Object.assign(new Error(message), { fatal: true });
  }

  function checkPlayable(data) {
    if (!data || typeof data !== 'object') throw new Error('YouTube sent an answer Pinpick could not read');
    const status = data.playabilityStatus || {};
    if (status.status !== 'OK') {
      throw new Error(String(status.reason || status.status || 'YouTube will not play this video').replace(/\.$/, ''));
    }
    const video = data.videoDetails || {};
    if (video.isUpcoming) throw fatalError('This video hasn’t started yet');
    if (video.isLive) throw fatalError('Live streams can’t be saved');
    if (!data.streamingData || !streams(data).length) throw new Error('This video has no downloadable formats');
    return data;
  }

  // Every stream in the player's answer, with both formats (progressive MP4, usually 360p) and
  // adaptive streams (picture alone, sound alone), keeping only ready-to-play addresses.
  function streams(info) {
    const sd = (info && info.streamingData) || {};
    const out = [];
    for (const [list, adaptive] of [[sd.formats, false], [sd.adaptiveFormats, true]]) {
      for (const f of list || []) {
        if (!f || typeof f.url !== 'string' || !/^https:\/\//.test(f.url)) continue;
        const clen = Number((f.url.match(/[?&]clen=(\d+)/) || [])[1]) || 0;
        out.push({
          url: f.url,
          mime: String(f.mimeType || ''),
          bitrate: Number(f.bitrate) || 0,
          width: Number(f.width) || 0,
          height: Number(f.height) || parseInt(f.qualityLabel, 10) || 0,
          label: f.qualityLabel || '',
          itag: f.itag,
          adaptive,
          size: Number(f.contentLength) || clen,
          audioSampleRate: Number(f.audioSampleRate) || 0,
        });
      }
    }
    return out;
  }

  const isMp4Video = (f) => /^video\/mp4(?:;|$)/i.test(f.mime);
  const isMp4Audio = (f) => /^audio\/mp4(?:;|$)/i.test(f.mime);
  const isAvc1 = (f) => /codecs="[^"]*avc1/i.test(f.mime);
  // Vertical videos (Shorts) are e.g. 1080x1920 ("1080p") or 2160x3840 ("2160p"), so compare by
  // the short side when both dimensions are known.
  const resOf = (f) => {
    if (f.width > 0 && f.height > 0) return Math.min(f.width, f.height);
    return f.height || parseInt(f.label, 10) || 0;
  };
  const byQuality = (a, b) => resOf(b) - resOf(a) || (isAvc1(b) - isAvc1(a)) || (b.bitrate - a.bitrate);
  const byBitrate = (a, b) => b.bitrate - a.bitrate;

  // The sound to encode as MP3: AAC in M4A first (Chrome decodes it everywhere and it is the
  // cleanest), otherwise the best stream YouTube offers (Opus in WebM).
  function pickAudio(info, { mp4Only = false } = {}) {
    const audio = streams(info).filter((f) => /^audio\//i.test(f.mime)).sort(byBitrate);
    const aac = audio.filter(isMp4Audio);
    if (mp4Only) return aac[0] || null;
    return aac[0] || audio[0] || null;
  }

  // The picture and (when possible) its sound for the chosen MP4 quality cap ("max" or a height).
  // Adaptive MP4 picture goes up to 2160p (AV1); at equal resolution H.264 (avc1) wins over AV1,
  // and `compatible: true` restricts to H.264 (plays in macOS Quick Look & QuickTime on every Mac)
  // when any H.264 stream exists. When `maxBytes` is set, oversized streams (e.g. >550 MB 4K) step
  // down automatically to the sharpest stream that fits rather than failing.
  function bestForCap(list, cap) {
    const under = list.filter((f) => resOf(f) && resOf(f) <= cap).sort(byQuality);
    if (under.length) return under[0];
    const above = list.filter((f) => resOf(f) && resOf(f) > cap).sort((a, b) => resOf(a) - resOf(b) || (isAvc1(b) - isAvc1(a)) || (b.bitrate - a.bitrate));
    if (above.length) return above[0];
    return list.slice().sort(byBitrate)[0] || null;
  }

  function pickMp4(info, quality = 'max', { compatible = false, maxBytes = 0 } = {}) {
    const cap = quality === 'max' || !quality ? Infinity : parseInt(quality, 10) || Infinity;
    const all = streams(info);
    const adaptiveAll = all.filter((f) => isMp4Video(f) && f.adaptive);
    const h264 = compatible ? adaptiveAll.filter(isAvc1) : [];
    const pool = h264.length ? h264 : adaptiveAll;
    const audio = pickAudio(info, { mp4Only: true });
    const fallback = bestForCap(all.filter((f) => isMp4Video(f) && !f.adaptive), cap);

    let video = null;
    if (maxBytes > 0 && audio) {
      const fits = pool.filter((f) => !f.size || !audio.size || f.size + audio.size <= maxBytes);
      if (fits.length) video = bestForCap(fits, cap);
      else if (fallback && (!fallback.size || fallback.size <= maxBytes)) {
        return { kind: 'video', url: fallback.url, ext: 'mp4', height: resOf(fallback), itag: fallback.itag };
      }
    }
    if (!video) video = bestForCap(pool, cap);

    if (video && audio) {
      return {
        kind: 'mux',
        url: video.url,
        audioUrl: audio.url,
        height: resOf(video),
        itag: video.itag,
        audioItag: audio.itag,
        fallback: fallback ? { kind: 'video', url: fallback.url, ext: 'mp4', height: resOf(fallback), itag: fallback.itag } : null,
      };
    }
    if (fallback) return { kind: 'video', url: fallback.url, ext: 'mp4', height: resOf(fallback), itag: fallback.itag };
    if (video) return { kind: 'silent', url: video.url, ext: 'mp4', height: resOf(video), itag: video.itag };
    return null;
  }

  function details(info) {
    const v = (info && info.videoDetails) || {};
    return { title: String(v.title || '').trim(), author: String(v.author || '').trim(), seconds: Number(v.lengthSeconds) || 0 };
  }

  // ---- YouTube search & song matching (for Instagram Sounds -> full MP3) ----
  const SEARCH_API = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
  const SEARCH_PAGE = 'https://www.youtube.com/results?search_query=';
  const SEARCH_CLIENT = { clientName: 'WEB', clientVersion: '2.20260708.00.00', hl: 'en', gl: 'US' };

  function parseInitialData(html) {
    if (!html || typeof html !== 'string') return null;
    const m =
      html.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]+?\});\s*<\/script>/) ||
      html.match(/window\["ytInitialData"\]\s*=\s*(\{[\s\S]+?\});\s*\n/);
    if (!m) return null;
    try {
      return JSON.parse(m[1]);
    } catch (_) {
      return null;
    }
  }

  function parseLength(text) {
    const parts = String(text || '').trim().split(':').map((n) => parseInt(n, 10));
    if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }

  function extractSearchResults(data) {
    const out = [];
    const seen = new Set();
    const txt = (x) => (x && (x.simpleText || (Array.isArray(x.runs) ? x.runs.map((r) => r.text).join('') : '')) || '').trim();
    const walk = (node) => {
      if (!node || typeof node !== 'object' || out.length >= 20) return;
      if (node.videoRenderer && node.videoRenderer.videoId) {
        const v = node.videoRenderer;
        const id = String(v.videoId);
        if (/^[\w-]{11}$/.test(id) && !seen.has(id)) {
          seen.add(id);
          const length = txt(v.lengthText);
          const seconds = parseLength(length);
          const thumbs = (v.thumbnail && v.thumbnail.thumbnails) || [];
          const thumb = (thumbs[thumbs.length - 1] && thumbs[thumbs.length - 1].url) || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
          // Skip live streams (no lengthText).
          if (seconds > 0) {
            out.push({
              id,
              title: txt(v.title),
              channel: txt(v.ownerText || v.longBylineText),
              length,
              seconds,
              thumb,
            });
          }
        }
        return;
      }
      if (Array.isArray(node)) node.forEach(walk);
      else Object.values(node).forEach(walk);
    };
    walk(data);
    return out;
  }

  async function search(query, context = {}) {
    const q = String(query || '').trim();
    if (!q) return [];
    // GET /results sends no Origin header, so it works directly from the service worker (~0.5-1s)
    // without needing or waking a YouTube tab (which can hang on suspended/sleeping tabs).
    if (!context.viaTab) {
      try {
        const res = await fetch(SEARCH_PAGE + encodeURIComponent(q), {
          credentials: 'omit',
          cache: 'no-store',
          headers: { accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' },
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const parsed = extractSearchResults(parseInitialData(await res.text()));
          if (parsed.length) return parsed;
        }
      } catch (_) {
        // Fall through to InnerTube search transport below.
      }
    }
    const body = JSON.stringify({ context: { client: SEARCH_CLIENT }, query: q });
    let data;
    if (searchTransport) {
      data = await searchTransport(body, { ...context, credentials: 'omit' });
    } else {
      const res = await fetch(SEARCH_API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
        body,
      });
      if (!res.ok) throw new Error(`YouTube search answered HTTP ${res.status}`);
      data = await res.json();
    }
    return extractSearchResults(data);
  }

  const normWords = (s) =>
    String(s || '')
      .replace(/['’‘´`]/g, '')
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || [];

  // Rank YouTube search candidates for a song: boost official audio / Topic channels and exact
  // duration matches (from Apple Song Finder), penalize loops, slowed/sped-up edits and clips.
  function rankSongMatches(results, { title = '', artist = '', ms = 0 } = {}, limit = 5) {
    const tWords = normWords(title);
    const aWords = normWords(artist).filter((w) => w.length > 1);
    const targetSec = ms ? Math.round(ms / 1000) : 0;
    const rawTitle = String(title || '').toLowerCase();
    const junk = /\b(slowed|reverb|sped\s*up|nightcore|karaoke|instrumental|8d\s*audio|1\s*hour|10\s*hours?|loop|reaction|tutorial|cover|piano\s*version|bass\s*boosted|acoustic|symphonic|orchestral|unplugged|remix)\b/i;

    const scored = (results || []).map((r, index) => {
      const hay = `${r.title} ${r.channel}`.toLowerCase();
      const words = new Set(normWords(hay));
      let score = Math.max(0, 6 - index * 0.6); // YouTube's own relevance baseline

      if (tWords.length) {
        const hit = tWords.filter((w) => words.has(w)).length;
        score += (hit / tWords.length) * 14;
      }
      if (aWords.length) {
        const hit = aWords.filter((w) => words.has(w)).length;
        score += (hit / aWords.length) * 10;
      }
      if (/\s-\s*topic$/i.test(r.channel)) score += 10;
      else if (aWords.length && normWords(r.channel).join('') === aWords.join('')) score += 8;
      else if (/vevo$/i.test(r.channel) || /\bofficial\s*audio\b/i.test(r.title)) score += 7;
      else if (/\bofficial\b/i.test(r.title)) score += 3;

      if (targetSec && r.seconds) {
        const diff = Math.abs(r.seconds - targetSec);
        if (diff <= 4) score += 12;
        else if (diff <= 12) score += 6;
        else if (diff > 45) score -= 12;
      }
      // Very short (<45s) or huge (>12m) videos are rarely a normal song track.
      if (r.seconds && r.seconds < 45 && (!targetSec || targetSec >= 60)) score -= 10;
      if (r.seconds && r.seconds > 720 && (!targetSec || targetSec <= 600)) score -= 12;
      if (junk.test(r.title) && !junk.test(rawTitle)) score -= 12;

      return { ...r, score: Math.round(score * 10) / 10 };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  return {
    CLIENTS,
    videoIdOf,
    player,
    clientOf,
    markRefused,
    invalidate: (id) => cache.delete(String(id || '')),
    setTransport,
    setSearchTransport,
    search,
    extractSearchResults,
    rankSongMatches,
    streams,
    pickAudio,
    pickMp4,
    details,
    clearCache: () => {
      cache.clear();
      refused.clear();
    },
  };
})();
