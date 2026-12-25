// Pinpick offscreen helper: the service worker can't make blob: URLs or write to a folder the
// user chose, so merging video + audio into one MP4, and saving into the chosen folder, happen here.

const activeControllers = new Map(); // jobKey -> AbortController
let anonJob = 0;
function abortError() {
  const err = new Error('Cancelled');
  err.name = 'AbortError';
  return err;
}
function checkAborted(signal) {
  if (signal && signal.aborted) throw abortError();
}
function runWithController(job, fn) {
  const ctrl = new AbortController();
  const key = job ? String(job) : `anon-${++anonJob}`;
  activeControllers.set(key, ctrl);
  return Promise.resolve()
    .then(() => fn(ctrl.signal))
    .finally(() => {
      if (activeControllers.get(key) === ctrl) activeControllers.delete(key);
    });
}

// Tell the service worker how much of a pick has arrived. A merged video is two files, counted together.
function meter(job) {
  const files = [];
  let last = 0;
  return () => {
    const f = { got: 0, size: 0 };
    files.push(f);
    return (got, size) => {
      Object.assign(f, { got, size });
      if (!job || Date.now() - last < 250) return;
      last = Date.now();
      const sum = (k) => files.reduce((n, x) => n + x[k], 0);
      chrome.runtime.sendMessage({ type: 'pinpick:bytes', job, got: sum('got'), size: files.every((x) => x.size) ? sum('size') : 0 }).catch(() => {});
    };
  };
}

const GOOGLEVIDEO = /^https:\/\/[^/]+\.googlevideo\.com\//;
const MAX_MERGE_BYTES = 550 * 1024 * 1024;
const clenOf = (url) => Number((String(url || '').match(/[?&]clen=(\d+)/) || [])[1]) || 0;

async function fetchStream(url, onBytes, opts = {}) {
  const { signal } = opts;
  checkAborted(signal);
  const res = await fetch(url, { cache: 'no-store', ...opts });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const size = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    checkAborted(signal);
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(got, size);
  }
  return new Blob(chunks, { type: res.headers.get('content-type') || '' });
}

// YouTube throttles single un-ranged GETs on googlevideo.com to ~1-2x playback bitrate (~30 KB/s
// for audio). Parallel HTTP Range chunks pull the exact same file at full speed (~1-3+ MB/s).
async function fetchChunked(url, onBytes, signal) {
  checkAborted(signal);
  const clen = clenOf(url);
  const chunkSize = clen > 16 * 1024 * 1024 ? 2 * 1024 * 1024 : 1024 * 1024;
  const concurrency = clen && clen <= 12 * 1024 * 1024 ? 6 : 4;

  const fetchRange = async (start, end, report) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      checkAborted(signal);
      try {
        const res = await fetch(url, {
          cache: 'no-store',
          credentials: 'omit',
          headers: { Range: `bytes=${start}-${end}` },
          signal,
        });
        if (!res.ok) {
          const err = new Error(`HTTP ${res.status} for ${url}`);
          err.status = res.status;
          throw err;
        }
        const type = res.headers.get('content-type') || '';
        const cr = res.headers.get('content-range') || '';
        const total = Number((cr.match(/\/(\d+)$/) || [])[1]) || 0;
        const reader = res.body.getReader();
        const bufs = [];
        let got = 0;
        for (;;) {
          checkAborted(signal);
          const { done, value } = await reader.read();
          if (done) break;
          bufs.push(value);
          got += value.length;
          if (report) report(value.length);
        }
        const bytes = new Uint8Array(got);
        let at = 0;
        for (const b of bufs) {
          bytes.set(b, at);
          at += b.length;
        }
        return { status: res.status, type, total, bytes };
      } catch (err) {
        if ((err && err.name === 'AbortError') || (signal && signal.aborted)) throw abortError();
        if ((err && (err.status === 401 || err.status === 403 || err.status === 404)) || attempt === 1) throw err;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  };

  let total = clen;
  let mime = '';
  let got = 0;
  const parts = [];
  const bump = (delta) => {
    got += delta;
    onBytes(got, total);
  };

  if (total > chunkSize) {
    const ranges = [];
    for (let s = 0; s < total; s += chunkSize) ranges.push([s, Math.min(total - 1, s + chunkSize - 1)]);
    let next = 0;
    let whole = null;
    const worker = async () => {
      while (!whole) {
        checkAborted(signal);
        const idx = next++;
        if (idx >= ranges.length) break;
        const [s, e] = ranges[idx];
        const r = await fetchRange(s, e, bump);
        if (!mime && r.type) mime = r.type;
        if (r.status === 200 && s === 0 && r.bytes.length >= total) {
          whole = r.bytes;
          return;
        }
        parts[idx] = r.bytes;
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, ranges.length) }, worker));
    checkAborted(signal);
    if (whole) return new Blob([whole], { type: mime });
    const assembled = parts.reduce((n, p) => n + (p ? p.length : 0), 0);
    if (assembled === total) return new Blob(parts, { type: mime });
    // Safety net: if any chunk came back short, fall back to a plain fetch.
    return fetchStream(url, onBytes, { credentials: 'omit', signal });
  }

  // Size not in URL (or small file): probe the first chunk; if it's the whole file we're done.
  const first = await fetchRange(0, chunkSize - 1, bump);
  mime = first.type;
  if (first.status === 200 || !first.total || first.bytes.length >= first.total) {
    return new Blob([first.bytes], { type: mime });
  }
  total = first.total;
  parts[0] = first.bytes;
  const ranges = [];
  for (let s = first.bytes.length; s < total; s += chunkSize) ranges.push([s, Math.min(total - 1, s + chunkSize - 1)]);
  let next = 0;
  const worker = async () => {
    for (;;) {
      checkAborted(signal);
      const idx = next++;
      if (idx >= ranges.length) break;
      const [s, e] = ranges[idx];
      const r = await fetchRange(s, e, bump);
      parts[idx + 1] = r.bytes;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, ranges.length) }, worker));
  checkAborted(signal);
  const assembled = parts.reduce((n, p) => n + (p ? p.length : 0), 0);
  if (assembled === total) return new Blob(parts, { type: mime });
  return fetchStream(url, onBytes, { credentials: 'omit', signal });
}

async function fetchBlob(url, onBytes, signal) {
  if (GOOGLEVIDEO.test(url)) return fetchChunked(url, onBytes, signal);
  return fetchStream(url, onBytes, { signal });
}
async function merge(videoUrl, audioUrl, job, signal) {
  checkAborted(signal);
  // Soft memory guard: keep huge 4K streams from silently OOM-crashing the offscreen tab.
  if (clenOf(videoUrl) + clenOf(audioUrl) > MAX_MERGE_BYTES) {
    throw new Error('This 4K video is over 550 MB — pick 1440p or 1080p so your browser does not run out of memory.');
  }
  const next = meter(job);
  let [video, audio] = await Promise.all(
    [videoUrl, audioUrl].map(async (url) => new Uint8Array(await (await fetchBlob(url, next(), signal)).arrayBuffer()))
  );
  checkAborted(signal);
  const out = PinpickMux.mux(video, audio);
  video = null;
  audio = null;
  return new Blob([out], { type: 'video/mp4' });
}

async function soundOnly(url, job, signal) {
  checkAborted(signal);
  let file = new Uint8Array(await (await fetchBlob(url, meter(job)(), signal)).arrayBuffer());
  checkAborted(signal);
  const out = PinpickMux.extractAudio(file);
  file = null;
  return new Blob([out], { type: 'audio/x-m4a' });
}

// ---- MP3 ----

// The LAME encoder is compiled to WebAssembly (vendor/wasm-media-encoders). It is loaded and
// compiled once here, then reused for every video in a batch.
let mp3Module = null;
function mp3Wasm() {
  if (!mp3Module) {
    mp3Module = fetch(chrome.runtime.getURL('vendor/wasm-media-encoders/mp3.wasm'))
      .then((res) => {
        if (!res.ok) throw new Error('The MP3 encoder is missing');
        return res.arrayBuffer();
      })
      .then((bytes) => WebAssembly.compile(bytes))
      .catch((err) => {
        mp3Module = null;
        throw err;
      });
  }
  return mp3Module;
}

// Minimal zero-dependency ID3v2.3 tag builder (UTF-16 text frames + optional APIC cover art)
// so saved MP3s show clean title, artist and artwork in Finder, Apple Music and video editors.
function utf16Frame(id, text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const body = new Uint8Array(3 + s.length * 2);
  body[0] = 1; // UTF-16 with BOM
  body[1] = 0xff;
  body[2] = 0xfe;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    body[3 + i * 2] = code & 0xff;
    body[4 + i * 2] = (code >> 8) & 0xff;
  }
  return id3Frame(id, body);
}

function apicFrame(bytes, mime) {
  if (!bytes || !bytes.length) return null;
  const m = /^image\/png/i.test(mime) ? 'image/png' : 'image/jpeg';
  const body = new Uint8Array(1 + m.length + 1 + 1 + 1 + bytes.length);
  let o = 0;
  body[o++] = 0; // Latin-1
  for (let i = 0; i < m.length; i++) body[o++] = m.charCodeAt(i);
  body[o++] = 0; // mime terminator
  body[o++] = 3; // front cover
  body[o++] = 0; // empty description
  body.set(bytes, o);
  return id3Frame('APIC', body);
}

function id3Frame(id, body) {
  const out = new Uint8Array(10 + body.length);
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
  const n = body.length;
  out[4] = (n >>> 24) & 0xff;
  out[5] = (n >>> 16) & 0xff;
  out[6] = (n >>> 8) & 0xff;
  out[7] = n & 0xff;
  out.set(body, 10);
  return out;
}

async function fetchCover(url, signal) {
  checkAborted(signal);
  if (!url || !/^https:\/\//.test(url)) return null;
  try {
    const timeout = AbortSignal.timeout(4500);
    const sig = signal && AbortSignal.any ? AbortSignal.any([timeout, signal]) : timeout;
    const res = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: sig });
    const mime = res.headers.get('content-type') || '';
    if (!res.ok || !/^image\/(?:jpeg|jpg|png)/i.test(mime)) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    checkAborted(signal);
    return bytes.length && bytes.length < 2e6 ? { bytes, mime } : null;
  } catch (_) {
    if (signal && signal.aborted) throw abortError();
    return null;
  }
}

async function buildId3(meta, signal) {
  checkAborted(signal);
  if (!meta || typeof meta !== 'object') return null;
  const frames = [];
  const push = (f) => f && frames.push(f);
  push(utf16Frame('TIT2', meta.title));
  push(utf16Frame('TPE1', meta.artist));
  push(utf16Frame('TALB', meta.album));
  const cover = await fetchCover(meta.coverUrl, signal);
  if (cover) push(apicFrame(cover.bytes, cover.mime));
  if (!frames.length) return null;
  const bodyLen = frames.reduce((n, f) => n + f.length, 0);
  const tag = new Uint8Array(10 + bodyLen);
  tag[0] = 0x49; tag[1] = 0x44; tag[2] = 0x33; // "ID3"
  tag[3] = 3; tag[4] = 0; tag[5] = 0; // v2.3.0
  // Synchsafe 28-bit size
  tag[6] = (bodyLen >>> 21) & 0x7f;
  tag[7] = (bodyLen >>> 14) & 0x7f;
  tag[8] = (bodyLen >>> 7) & 0x7f;
  tag[9] = bodyLen & 0x7f;
  let o = 10;
  for (const f of frames) {
    tag.set(f, o);
    o += f.length;
  }
  return tag;
}

// Fetch a video's sound (M4A or WebM/Opus), decode it to PCM with the browser's own audio decoder,
// and encode it as MP3 at the chosen constant bitrate (kbps). Everything happens on this machine.
async function toMp3(url, bitrate, job, meta, signal) {
  checkAborted(signal);
  const [file, tag] = await Promise.all([fetchBlob(url, meter(job)(), signal), buildId3(meta, signal)]);
  checkAborted(signal);
  const bytes = await file.arrayBuffer();
  checkAborted(signal);
  if (!self.OfflineAudioContext) throw new Error('This browser cannot convert audio to MP3');
  const context = new OfflineAudioContext(2, 1, 44100);
  let audio;
  try {
    audio = await context.decodeAudioData(bytes);
  } catch (err) {
    throw new Error(`Could not read the video's sound (${(err && err.message) || err})`);
  }
  checkAborted(signal);
  if (!audio || !audio.numberOfChannels || !audio.length) throw new Error("This video's sound is empty");
  const channels = Math.min(2, audio.numberOfChannels);
  const left = audio.getChannelData(0);
  const right = channels === 2 ? audio.getChannelData(1) : null;
  const sampleRate = audio.sampleRate;
  const WME = self.WasmMediaEncoder;
  if (!WME) throw new Error('The MP3 encoder did not load');
  const encoder = await WME.createEncoder('audio/mpeg', await mp3Wasm());
  checkAborted(signal);
  const kbps = [8, 16, 24, 32, 40, 48, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320].includes(Number(bitrate)) ? Number(bitrate) : 320;
  encoder.configure({ channels, sampleRate, bitrate: kbps });
  const chunks = tag ? [tag] : [];
  let total = 0;
  const STEP = 1152 * 8;
  for (let i = 0, block = 0; i < left.length; i += STEP, block++) {
    const samples = channels === 2 ? [left.subarray(i, i + STEP), right.subarray(i, i + STEP)] : [left.subarray(i, i + STEP)];
    const out = encoder.encode(samples);
    if (out && out.length) {
      chunks.push(new Uint8Array(out)); // copy: the encoder reuses its output buffer
      total += out.length;
    }
    // Yield periodically on long tracks so other offscreen jobs, progress updates and cancels keep moving.
    if ((block & 255) === 255) {
      checkAborted(signal);
      await new Promise((r) => setTimeout(r, 0));
      checkAborted(signal);
    }
  }
  checkAborted(signal);
  const tail = encoder.finalize();
  if (tail && tail.length) {
    chunks.push(new Uint8Array(tail));
    total += tail.length;
  }
  if (!total) throw new Error('The MP3 came out empty');
  return new Blob(chunks, { type: 'audio/mpeg' });
}

function errReply(err) {
  return {
    ok: false,
    error: String((err && err.message) || err),
    aborted: !!(err && err.name === 'AbortError'),
    code: err && err.code,
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'pinpick-offscreen') return;

  if (msg.type === 'cancel-jobs') {
    const jobs = Array.isArray(msg.jobs) ? msg.jobs : [];
    for (const job of jobs) {
      const key = String(job);
      const ctrl = activeControllers.get(key);
      if (ctrl) {
        ctrl.abort();
        activeControllers.delete(key);
      }
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'cancel-all') {
    for (const ctrl of activeControllers.values()) ctrl.abort();
    activeControllers.clear();
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'mux' || msg.type === 'sound') {
    runWithController(msg.job, async (signal) => {
      const merged = msg.type === 'sound' ? await soundOnly(msg.url, msg.job, signal) : await merge(msg.videoUrl, msg.audioUrl, msg.job, signal);
      checkAborted(signal);
      const url = URL.createObjectURL(merged);
      // Backstop: free memory even if the download never reports back.
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
      return { ok: true, url, size: merged.size };
    }).then(sendResponse, (err) => sendResponse(errReply(err)));
    return true;
  }

  if (msg.type === 'mp3') {
    runWithController(msg.job, async (signal) => {
      const blob = await toMp3(msg.url, msg.bitrate, msg.job, msg.meta, signal);
      checkAborted(signal);
      const url = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
      return { ok: true, url, size: blob.size };
    }).then(sendResponse, (err) => sendResponse(errReply(err)));
    return true;
  }

  if (msg.type === 'folder-status') {
    PinpickFolder.status().then(sendResponse, () => sendResponse({ has: false }));
    return true;
  }

  // What's already in the chosen folder: { top } for one folder, { folders } for the list, { same } for a file.
  if (msg.type === 'folder-look') {
    (async () => {
      if (msg.holds) return { same: await PinpickFolder.holds(msg.parts, msg.holds.name, msg.holds.size) };
      if (msg.parts) return { top: await PinpickFolder.highest(msg.parts) };
      return { folders: await PinpickFolder.folders() };
    })().then(sendResponse, () => sendResponse({}));
    return true;
  }

  // Save one pick into the chosen folder: a file's address, a video + audio pair to merge first,
  // or a video's sound to convert to MP3 first.
  if (msg.type === 'folder-save') {
    runWithController(msg.job, async (signal) => {
      const blob = msg.mp3Bitrate
        ? await toMp3(msg.url, msg.mp3Bitrate, msg.job, msg.meta, signal)
        : msg.soundOnly
          ? await soundOnly(msg.url, msg.job, signal)
          : msg.audioUrl
            ? await merge(msg.url, msg.audioUrl, msg.job, signal)
            : await fetchBlob(msg.url, meter(msg.job)(), signal);
      checkAborted(signal);
      const path = await PinpickFolder.write(msg.parts || [], msg.name, blob);
      return { ok: true, path };
    }).then(sendResponse, (err) => sendResponse(errReply(err)));
    return true;
  }

  if (msg.type === 'revoke' && msg.url) {
    URL.revokeObjectURL(msg.url);
  }
});
