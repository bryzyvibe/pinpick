// Pinpick offscreen helper: the service worker can't make blob: URLs or write to a folder the
// user chose, so merging video + audio into one MP4, and saving into the chosen folder, happen here.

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

async function fetchBlob(url, onBytes) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const size = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(got, size);
  }
  return new Blob(chunks, { type: res.headers.get('content-type') || '' });
}
async function merge(videoUrl, audioUrl, job) {
  const next = meter(job);
  const [video, audio] = await Promise.all(
    [videoUrl, audioUrl].map(async (url) => new Uint8Array(await (await fetchBlob(url, next())).arrayBuffer()))
  );
  return new Blob([PinpickMux.mux(video, audio)], { type: 'video/mp4' });
}

async function soundOnly(url, job) {
  const file = new Uint8Array(await (await fetchBlob(url, meter(job)())).arrayBuffer());
  return new Blob([PinpickMux.extractAudio(file)], { type: 'audio/x-m4a' });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'pinpick-offscreen') return;

  if (msg.type === 'mux' || msg.type === 'sound') {
    (async () => {
      const merged = msg.type === 'sound' ? await soundOnly(msg.url, msg.job) : await merge(msg.videoUrl, msg.audioUrl, msg.job);
      const url = URL.createObjectURL(merged);
      // Backstop: free memory even if the download never reports back.
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
      return { ok: true, url, size: merged.size };
    })().then(sendResponse, (err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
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

  // Save one pick into the chosen folder: a file's address, or a video + audio pair to merge first.
  if (msg.type === 'folder-save') {
    (async () => {
      const blob = msg.soundOnly ? await soundOnly(msg.url, msg.job) : msg.audioUrl ? await merge(msg.url, msg.audioUrl, msg.job) : await fetchBlob(msg.url, meter(msg.job)());
      const path = await PinpickFolder.write(msg.parts || [], msg.name, blob);
      return { ok: true, path };
    })().then(sendResponse, (err) => sendResponse({ ok: false, error: String((err && err.message) || err), code: err && err.code }));
    return true;
  }

  if (msg.type === 'revoke' && msg.url) {
    URL.revokeObjectURL(msg.url);
  }
});
