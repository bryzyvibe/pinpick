// Pinpick offscreen helper: the service worker can't make blob: URLs or write to a folder the
// user chose, so merging video + audio into one MP4, and saving into the chosen folder, happen here.

async function bytes(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'pinpick-offscreen') return;

  if (msg.type === 'mux') {
    (async () => {
      const [video, audio] = await Promise.all([bytes(msg.videoUrl), bytes(msg.audioUrl)]);
      const merged = PinpickMux.mux(video, audio);
      const url = URL.createObjectURL(new Blob([merged], { type: 'video/mp4' }));
      // Backstop: free memory even if the download never reports back.
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
      return { ok: true, url, size: merged.length };
    })().then(sendResponse, (err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true;
  }

  if (msg.type === 'folder-status') {
    PinpickFolder.status().then(sendResponse, () => sendResponse({ has: false }));
    return true;
  }

  // Save one pick into the chosen folder: a file's address, or a video + audio pair to merge first.
  if (msg.type === 'folder-save') {
    (async () => {
      let blob;
      if (msg.audioUrl) {
        const [video, audio] = await Promise.all([bytes(msg.url), bytes(msg.audioUrl)]);
        blob = new Blob([PinpickMux.mux(video, audio)], { type: 'video/mp4' });
      } else {
        const res = await fetch(msg.url, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        blob = await res.blob();
      }
      const path = await PinpickFolder.write(msg.parts || [], msg.name, blob);
      return { ok: true, path };
    })().then(sendResponse, (err) => sendResponse({ ok: false, error: String((err && err.message) || err), code: err && err.code }));
    return true;
  }

  if (msg.type === 'revoke' && msg.url) {
    URL.revokeObjectURL(msg.url);
  }
});
